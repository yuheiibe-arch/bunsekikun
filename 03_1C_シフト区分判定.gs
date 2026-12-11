/**
 * ============================================================================
 * 03_1C_シフト区分判定.gs
 * - シフト上の「休館・休診」行を破棄前に ctx._closedClinicDateSet へ記録し、休館日の誤不在計上を防止
 * - 『常勤時給』マスタによる常勤判定・スポット応募からの常勤休出除外
 * ============================================================================
 */

function resolveFullTimeStatusForShift_(raw, normName, wageNum, ctx, isLeaveRow) {
  const FALLBACK_FT_WAGE = 10000;
  const ftMaster = ctx.ftWages || { byId: new Map(), byName: new Map() };
  const cleanId = normalizeLicenseKeyForMaster_(raw.id);
  const combinedHint = `${raw.tp || ''} ${raw.rm || ''} ${raw.sc || ''}`;
  const hasExplicitPartTimeWord = /非常勤|アルバイト|スポット/.test(combinedHint);

  let matchedRecords = cleanId ? (ftMaster.byId.get(cleanId) || null) : null;
  if (!matchedRecords && !cleanId && normName) {
    matchedRecords = ftMaster.byName.get(normName) || null;
  }

  if (matchedRecords && matchedRecords.length > 0) {
    const activeRec = matchedRecords.find(r => raw.d >= r.hireDate && raw.d <= r.retireDate);
    if (activeRec) {
      return {
        isFullTime: true,
        ftHourlyWage: activeRec.hourlyWage > 0 ? activeRec.hourlyWage : FALLBACK_FT_WAGE,
        ftMatchStatus: activeRec.hasExplicitWage ? 'FT_MASTER_MATCH' : 'FT_MASTER_BLANK_WAGE_10000'
      };
    }
    if (isLeaveRow || wageNum > 0 || hasExplicitPartTimeWord) {
      return { isFullTime: false, ftHourlyWage: 0, ftMatchStatus: 'OUTSIDE_TENURE_SPOT' };
    }
    return { isFullTime: true, ftHourlyWage: FALLBACK_FT_WAGE, ftMatchStatus: 'FT_OUTSIDE_TENURE_ZERO_WAGE_10000' };
  }

  if (isLeaveRow) {
    return { isFullTime: false, ftHourlyWage: 0, ftMatchStatus: 'LEAVE_PENDING_PROFILE' };
  }

  if (wageNum === 0 && !hasExplicitPartTimeWord && raw.tp !== '定期') {
    return { isFullTime: true, ftHourlyWage: FALLBACK_FT_WAGE, ftMatchStatus: 'FT_UNLISTED_ZERO_WAGE_10000' };
  }

  return { isFullTime: false, ftHourlyWage: 0, ftMatchStatus: 'PART_TIME_OR_SPOT' };
}

function classifySingleShiftRecord_(raw, ctx) {
  const rawNameStr = String(raw.n || '').trim();
  const rawClinicStr = String(raw.c || '').trim();
  const allHintStr = `${raw.tp || ''} ${raw.rm || ''} ${raw.sc || ''}`;

  // 休館・休診レコードがある場合は、その日の該当拠点を「休館日」として記録してから除外する
  if (/休館|休診/.test(rawNameStr) || /休館|休診/.test(rawClinicStr) || /休館日|施設休館|全館休館|正月休診/.test(allHintStr)) {
    const dpTmp = (String(raw.dp || '').includes('内科') || rawClinicStr.includes('内科')) ? '内科' : '小児科';
    if (dpTmp === '小児科' && raw.d) {
      const cleanCTmp = cleanClinicRawNameForLookup_(rawClinicStr.replace(/[（(]?(休館|休診)[）)]?/g, ''));
      const cInfoTmp = (raw.cNo && Number(raw.cNo) < 1000 && (ctx.clinics.byNoDept.get(`${Number(raw.cNo)}_小児科`) || ctx.clinics.byNoDept.get(`${raw.cNo}_小児科`)))
        || ctx.clinics.byNameDept.get(`${cleanCTmp}_小児科`) || ctx.clinics.byName.get(cleanCTmp);
      if (cInfoTmp) {
        if (!ctx._closedClinicDateSet) ctx._closedClinicDateSet = new Set();
        ctx._closedClinicDateSet.add(`${raw.d}_${cInfoTmp.name}`);
      }
    }
    return null;
  }

  if (/勤務なし|医師不在|募集枠|ダミー|テスト/.test(rawNameStr)) return null;

  const normName = normalizeDoctorNameForAgent_(rawNameStr);
  if (!normName && !raw.id) return null;

  const isYukyu = raw.tp === '有給' || /有給|有休|休暇/.test(raw.c) || raw.cNo === '1017';
  const isKekkin = raw.tp === '欠勤' || /欠勤/.test(raw.c) || raw.cNo === '1018';
  if (!isYukyu && !isKekkin) {
    if (/バックアップ|院外|ワクチン|医師会|嘱託医|研修/.test(raw.c) || (raw.cNo && Number(raw.cNo) >= 1000)) return null;
    if (raw.dp && !/小児科|内科/.test(raw.dp)) return null;
  }

  const cleanC = cleanClinicRawNameForLookup_(raw.c);
  const dp = raw.dp.includes('内科') || raw.c.includes('内科') ? '内科' : '小児科';
  const cInfo = (raw.cNo && (ctx.clinics.byNoDept.get(`${Number(raw.cNo)}_${dp}`) || ctx.clinics.byNoDept.get(`${raw.cNo}_${dp}`)))
    || ctx.clinics.byNameDept.get(`${cleanC}_${dp}`) || ctx.clinics.byName.get(cleanC);

  if (!isYukyu && !isKekkin && !cInfo) return null;

  const canonicalClinic = cInfo ? cInfo.name : cleanC;
  const area = cInfo ? cInfo.area : 'その他';
  const cNo = cInfo && cInfo.cNo ? cInfo.cNo : raw.cNo;
  const workMin = calcWorkMinutesExcludingBreak_(raw.iv || raw.t);
  const wageNum = Number(raw.w || 0);
  const allNotes = `${raw.rm} ${raw.sc}`;

  const spDoc = (raw.id && ctx.specialDocs.byId.get(raw.id)) || ctx.specialDocs.byName.get(normName);
  const isShoteiKyushutsu = /所定休出|所定外休出|所定外勤務/.test(allNotes);
  const ftInfo = resolveFullTimeStatusForShift_(raw, normName, wageNum, ctx, isYukyu || isKekkin);

  let docType = '非常勤', isScheduledRegular = false;

  if (ftInfo.isFullTime) {
    docType = '常勤';
    isScheduledRegular = !isShoteiKyushutsu && wageNum === 0;
  } else {
    const contractRules = [...parseRegularContractRules_(raw.rm), ...(spDoc ? spDoc.rules : [])];
    const isExplicitRegularText = /定期非常勤|定期勤務/.test(allNotes);
    if (contractRules.length > 0 || raw.tp === '定期' || isExplicitRegularText || ((isYukyu || isKekkin) && Boolean(spDoc))) {
      docType = '定期非常勤';
      const dow = new Date(raw.d).getDay();
      const matchedRule = contractRules.length === 0 || contractRules.some(r => r.dayOfWeek === dow && (!r.workplace || canonicalClinic.includes(r.workplace) || r.workplace.includes(canonicalClinic)));
      isScheduledRegular = !isYukyu && !isKekkin && matchedRule && !/急遽|ヘルプ|欠勤対応|特別時給|スポット/.test(raw.sc);
    }
  }

  const effectiveShoteiKyushutsu = ftInfo.isFullTime && !isYukyu && !isKekkin && (isShoteiKyushutsu || wageNum > 0);
  const isCountedAsApplication = !isYukyu && !isKekkin && docType !== '常勤' && !isScheduledRegular;

  const useSpAsAgency = ctx.settings.get('USE_SPECIAL_DOCTOR_AS_AGENCY') !== 'FALSE';
  const agencyKwList = (ctx.settings.get('AGENCY_KEYWORDS') || 'MRT,MTR,エムスリー,m3,エムステージ,民間医局,マイナビ,Stylish,メディウェル').split(',').map(s => s.trim()).filter(Boolean);
  const isAgency = (useSpAsAgency && Boolean(spDoc))
    || agencyKwList.some(kw => allNotes.toLowerCase().includes(kw.toLowerCase()))
    || (allNotes.includes('紹介') && !allNotes.includes('直接'));

  const isSpecialWage = !ftInfo.isFullTime && !isYukyu && !isKekkin && checkIsSpecialWageShift_(raw, canonicalClinic, cNo, dp, wageNum, workMin, allNotes, ctx);
  const isSbuDoc = (raw.id && ctx.sbuDocs.ids.has(raw.id)) || ctx.sbuDocs.names.has(normName);
  const isFtReqDoc = (raw.id && ctx.ftReqDocs.ids.has(raw.id)) || ctx.ftReqDocs.names.has(normName);

  return {
    ...raw, normName, canonicalClinic, cNo, dp, area, workMin, wageNum,
    ftHourlyWage: ftInfo.ftHourlyWage, ftMatchStatus: ftInfo.ftMatchStatus,
    isYukyu, isKekkin, docType, isScheduledRegular,
    isShoteiKyushutsu: effectiveShoteiKyushutsu,
    isCountedAsApplication, route: isAgency ? '紹介会社' : '直接応募',
    isSpecialWage, isSbuDoc, isFtReqDoc,
    hasSpotRequestAllowance: /依頼手当/.test(allNotes) && docType !== '常勤',
    hasMoveAllowance: /移動手当|拠点移動/.test(allNotes),
    hasFtRequestAllowance: isFtReqDoc && (/依頼手当/.test(allNotes) || effectiveShoteiKyushutsu),
    hasSbuAllowance: isSbuDoc && /SBU/.test(allNotes)
  };
}

function parseRegularContractRules_(text) {
  if (!text) return [];
  const dayMap = { '日': 0, '月': 1, '火': 2, '水': 3, '木': 4, '金': 5, '土': 6 };
  const rules = [];
  String(text).split(/\r?\n/).forEach(line => {
    const wpMatches = [...line.matchAll(/【([^】]+)】[^【]*?(月|火|水|木|金|土|日)曜日?/g)];
    if (wpMatches.length > 0) wpMatches.forEach(m => rules.push({ workplace: m[1].replace(/[（(].*?[）)]/g, '').trim(), dayOfWeek: dayMap[m[2]] }));
    else {
      const dm = line.match(/(月|火|水|木|金|土|日)曜日?/), wm = line.match(/【([^】]+)】/);
      if (dm) rules.push({ workplace: wm ? wm[1].trim() : '', dayOfWeek: dayMap[dm[1]] });
    }
  });
  return rules;
}

function checkIsSpecialWageShift_(raw, clinic, cNo, dp, wageNum, workMin, allNotes, ctx) {
  if (/特別時給/.test(allNotes)) return true;
  if (wageNum <= 0 || workMin <= 0) return false;
  const wageMap = raw.d >= '2026/04/01' ? ctx.wages2026 : ctx.wages2025;
  const wEntry = (cNo && (wageMap.get(`ID:${Number(cNo)}_${dp}`) || wageMap.get(`ID:${cNo}_${dp}`))) || wageMap.get(`NAME:${clinic}_${dp}`);
  if (!wEntry) return false;
  const dObj = new Date(raw.d);
  const isHol = dObj.getDay() === 0 || ctx.holidays.has(raw.d);
  const rates = isHol ? wEntry.hol : (dObj.getDay() === 6 ? wEntry.sat : wEntry.wk);
  const maxStdUnit = Math.max(...rates);
  return (raw.uMax > maxStdUnit) || (Math.round(wageNum / (workMin / 60)) > maxStdUnit + 100);
}