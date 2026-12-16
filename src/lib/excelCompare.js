import XLSX from "xlsx-js-style";
import { analyzeAttendanceRange } from "./attendance";

const HEADER_ALIASES = {
  empNo: ["empno", "employeeid", "empid", "employeeno", "id", "epf", "epfno", "staffid", "emp"],
  inDate: ["indate", "date"],
  inTime: ["intime", "in"],
  outTime: ["outtime", "out"],
  outDate: ["outdate"]
};

function normalizeHeaderKey(val) {
  return String(val ?? "")
    .toLowerCase()
    .replace(/[\s_\-\.]/g, "");
}

export function formatExcelMDY(dateOrStr) {
  if (!dateOrStr || dateOrStr === "-") return "-";
  if (dateOrStr instanceof Date) {
    const m = String(dateOrStr.getMonth() + 1).padStart(2, "0");
    const d = String(dateOrStr.getDate()).padStart(2, "0");
    const y = dateOrStr.getFullYear();
    return `${m}/${d}/${y}`;
  }
  const parts = String(dateOrStr).split("-");
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}/${parts[0]}`;
  }
  return String(dateOrStr);
}

export function formatExcelTime(timeStr) {
  if (!timeStr || timeStr === "-") return "-";
  const [hh, mm] = String(timeStr).split(":");
  if (hh === undefined || mm === undefined) return String(timeStr);
  const cleanHour = String(parseInt(hh, 10));
  return `${cleanHour}.${mm}`;
}

function formatMinutesToExcelTime(mins) {
  if (mins === null || mins === undefined) return "-";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}.${String(m).padStart(2, "0")}`;
}

export function normalizeDateToYMD(val) {
  if (val === null || val === undefined || val === "" || val === "-") return null;

  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, "0");
    const d = String(val.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  if (typeof val === "number" && val > 20000 && val < 100000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
    }
  }

  const str = String(val).trim();
  if (!str || str === "-") return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = str.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }

  // MM/DD/YYYY or DD/MM/YYYY (also with -)
  m = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const p1 = parseInt(m[1], 10);
    const p2 = parseInt(m[2], 10);
    const year = m[3];
    // If p1 > 12, p1 must be day (DD/MM/YYYY); otherwise treat as MM/DD/YYYY
    let month = p1;
    let day = p2;
    if (p1 > 12 && p2 <= 12) {
      day = p1;
      month = p2;
    }
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return null;
}

export function parseTimeToMinutes(val) {
  if (val === null || val === undefined || val === "" || val === "-") return null;

  if (typeof val === "number") {
    // Excel time fraction of a day (e.g. 0.33055 -> 07:56)
    if (val >= 0 && val < 1) {
      return Math.round(val * 24 * 60);
    }
    // Numeric H.MM (e.g. 7.56 or 17.15)
    const strNum = val.toFixed(2);
    const [hh, mm] = strNum.split(".");
    const hNum = parseInt(hh, 10);
    const mNum = parseInt(mm, 10);
    if (!isNaN(hNum) && !isNaN(mNum) && hNum >= 0 && hNum <= 23 && mNum >= 0 && mNum <= 59) {
      return hNum * 60 + mNum;
    }
  }

  const str = String(val).trim().toUpperCase();
  if (!str || str === "-") return null;

  // Handle AM/PM
  const ampmMatch = str.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(AM|PM)$/);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const min = parseInt(ampmMatch[2], 10);
    const meridiem = ampmMatch[3];
    if (meridiem === "PM" && h < 12) h += 12;
    if (meridiem === "AM" && h === 12) h = 0;
    return h * 60 + min;
  }

  // Handle H:MM, HH:MM, H.MM, HH.MM, HH:MM:SS
  const timeMatch = str.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);
  if (timeMatch) {
    const h = parseInt(timeMatch[1], 10);
    const min = parseInt(timeMatch[2], 10);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      return h * 60 + min;
    }
  }

  return null;
}

export function inspectUploadedExcel(workbook, sheetName) {
  const ws = workbook.Sheets[sheetName];
  if (!ws) return null;

  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  let headerRowIndex = -1;
  let colMap = { empNo: -1, inDate: -1, inTime: -1, outTime: -1, outDate: -1 };

  for (let r = 0; r < Math.min(aoa.length, 25); r++) {
    const row = aoa[r] || [];
    const candidate = { empNo: -1, inDate: -1, inTime: -1, outTime: -1, outDate: -1 };

    row.forEach((cell, cIdx) => {
      const key = normalizeHeaderKey(cell);
      if (!key) return;
      if (candidate.empNo === -1 && HEADER_ALIASES.empNo.includes(key)) candidate.empNo = cIdx;
      else if (candidate.inDate === -1 && HEADER_ALIASES.inDate.includes(key)) candidate.inDate = cIdx;
      else if (candidate.inTime === -1 && HEADER_ALIASES.inTime.includes(key)) candidate.inTime = cIdx;
      else if (candidate.outTime === -1 && HEADER_ALIASES.outTime.includes(key)) candidate.outTime = cIdx;
      else if (candidate.outDate === -1 && HEADER_ALIASES.outDate.includes(key)) candidate.outDate = cIdx;
    });

    const foundCount = Object.values(candidate).filter((v) => v !== -1).length;
    if (foundCount >= 3 && (candidate.inDate !== -1 || candidate.inTime !== -1)) {
      headerRowIndex = r;
      colMap = candidate;
      break;
    }
  }

  if (headerRowIndex === -1) {
    return {
      aoa,
      headers: aoa[0] || [],
      headerRowIndex: 0,
      colMap,
      detectedEmpIds: []
    };
  }

  const empSet = new Set();
  for (let r = headerRowIndex + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    if (colMap.empNo !== -1) {
      const rawEmp = String(row[colMap.empNo] ?? "").trim();
      if (rawEmp && rawEmp !== "-") {
        const cleaned = rawEmp.replace(/^ID\s*:?\s*/i, "").trim();
        if (cleaned) empSet.add(cleaned);
      }
    }
  }

  const detectedEmpIds = Array.from(empSet).sort((a, b) => {
    const na = parseInt(a, 10);
    const nb = parseInt(b, 10);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return a.localeCompare(b);
  });

  return {
    aoa,
    headers: aoa[headerRowIndex] || [],
    headerRowIndex,
    colMap,
    detectedEmpIds
  };
}

export function compareAndFillWorkbook({
  workbook,
  sheetName,
  headerRowIndex,
  colMap,
  fileText,
  startDate,
  endDate,
  toleranceMinutes = 2
}) {
  const ws = workbook.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
  const headerLen = (aoa[headerRowIndex] || []).length;

  // 1. Collect all employee IDs present in the uploaded Excel
  const empOrder = [];
  const empSet = new Set();
  let lastSeenEmp = "";

  for (let r = headerRowIndex + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const rawEmp = colMap.empNo !== -1 ? String(row[colMap.empNo] ?? "").trim() : "";
    const cleaned = rawEmp.replace(/^ID\s*:?\s*/i, "").trim();
    if (cleaned && cleaned !== "-") {
      lastSeenEmp = cleaned;
      if (!empSet.has(cleaned)) {
        empSet.add(cleaned);
        empOrder.push(cleaned);
      }
    }
  }

  // 2. Generate biometric records (non-ABSENT) for each detected employee
  const bioMap = new Map(); // key: `${empId}__${ymdDate}` -> bioRecord
  const bioListByEmp = new Map(); // empId -> bioRecord[]

  empOrder.forEach((empId) => {
    const report = analyzeAttendanceRange(fileText, empId, startDate, endDate);
    const validRecords = [];
    report.dailyRecords.forEach((rec) => {
      if (rec.status === "ABSENT") return;
      const inYMD = rec.inTime !== "-" && rec.inDateTime ? normalizeDateToYMD(rec.inDateTime) : rec.date;
      const outYMD = rec.outTime !== "-" && rec.outDateTime ? normalizeDateToYMD(rec.outDateTime) : null;
      const item = {
        empId,
        inYMD,
        outYMD,
        inDateDisplay: formatExcelMDY(inYMD),
        inTimeDisplay: formatExcelTime(rec.inTime),
        outTimeDisplay: formatExcelTime(rec.outTime),
        outDateDisplay: outYMD ? formatExcelMDY(outYMD) : "-",
        inMins: parseTimeToMinutes(rec.inTime),
        outMins: parseTimeToMinutes(rec.outTime),
        status: rec.status
      };
      bioMap.set(`${empId}__${inYMD}`, item);
      validRecords.push(item);
    });
    bioListByEmp.set(empId, validRecords);
  });

  // 3. Walk user rows, compare & fill missing cells in existing rows
  const usedKeys = new Set();
  const rowColors = new Map(); // rowIndex -> "yellow" | "pink"
  const lastRowByEmp = new Map(); // empId -> rowIndex
  const stats = {
    detectedEmployees: empOrder,
    matchedYellow: 0,
    filledExistingPink: 0,
    addedNewPink: 0,
    details: []
  };

  lastSeenEmp = "";
  for (let r = headerRowIndex + 1; r < aoa.length; r++) {
    const row = [...(aoa[r] || [])];
    while (row.length < headerLen) row.push("");
    aoa[r] = row;

    const rawEmp = colMap.empNo !== -1 ? String(row[colMap.empNo] ?? "").trim() : "";
    const cleanedEmp = rawEmp.replace(/^ID\s*:?\s*/i, "").trim();
    const empId = cleanedEmp && cleanedEmp !== "-" ? cleanedEmp : lastSeenEmp;
    if (cleanedEmp && cleanedEmp !== "-") lastSeenEmp = cleanedEmp;
    if (!empId) continue;

    lastRowByEmp.set(empId, r);

    const userInYMD = colMap.inDate !== -1 ? normalizeDateToYMD(row[colMap.inDate]) : null;
    if (colMap.inDate !== -1 && typeof row[colMap.inDate] === "number" && userInYMD) {
      row[colMap.inDate] = formatExcelMDY(userInYMD);
    }
    const rawOutYMD = colMap.outDate !== -1 ? normalizeDateToYMD(row[colMap.outDate]) : null;
    if (colMap.outDate !== -1 && typeof row[colMap.outDate] === "number" && rawOutYMD) {
      row[colMap.outDate] = formatExcelMDY(rawOutYMD);
    }
    if (!userInYMD) continue;

    const key = `${empId}__${userInYMD}`;
    const bio = bioMap.get(key);
    if (!bio) continue;

    usedKeys.add(key);

    const userInMins = colMap.inTime !== -1 ? parseTimeToMinutes(row[colMap.inTime]) : null;
    const userOutMins = colMap.outTime !== -1 ? parseTimeToMinutes(row[colMap.outTime]) : null;
    const userOutYMD = rawOutYMD;

    const isUserMissing = userInMins === null || userOutMins === null || !userOutYMD;

    if (isUserMissing) {
      if (colMap.inDate !== -1) row[colMap.inDate] = bio.inDateDisplay;
      if (colMap.inTime !== -1) row[colMap.inTime] = bio.inTimeDisplay;
      if (colMap.outTime !== -1) row[colMap.outTime] = bio.outTimeDisplay;
      if (colMap.outDate !== -1) row[colMap.outDate] = bio.outDateDisplay;
      rowColors.set(r, "pink");
      stats.filledExistingPink++;
      stats.details.push({
        empId,
        date: bio.inDateDisplay,
        type: "filled",
        inTime: bio.inTimeDisplay,
        outTime: bio.outTimeDisplay,
        outDate: bio.outDateDisplay
      });
    } else {
      const inTimeMatch = bio.inMins !== null && Math.abs(userInMins - bio.inMins) <= toleranceMinutes;
      const outTimeMatch = bio.outMins !== null && Math.abs(userOutMins - bio.outMins) <= toleranceMinutes;
      const outDateMatch = bio.outYMD !== null && userOutYMD === bio.outYMD;

      if (inTimeMatch && outTimeMatch && outDateMatch) {
        if (colMap.inDate !== -1) row[colMap.inDate] = formatExcelMDY(userInYMD);
        if (colMap.inTime !== -1) row[colMap.inTime] = formatMinutesToExcelTime(userInMins);
        if (colMap.outTime !== -1) row[colMap.outTime] = formatMinutesToExcelTime(userOutMins);
        if (colMap.outDate !== -1) row[colMap.outDate] = formatExcelMDY(userOutYMD);
        rowColors.set(r, "yellow");
        stats.matchedYellow++;
        stats.details.push({
          empId,
          date: bio.inDateDisplay,
          type: "matched",
          inTime: bio.inTimeDisplay,
          outTime: bio.outTimeDisplay,
          outDate: bio.outDateDisplay
        });
      }
    }
  }

  // 4. Insert missing biometric rows for each employee in chronological date order
  const additionsByEmp = new Map();
  empOrder.forEach((empId) => {
    const records = bioListByEmp.get(empId) || [];
    const missing = records
      .filter((rec) => !usedKeys.has(`${empId}__${rec.inYMD}`))
      .sort((a, b) => a.inYMD.localeCompare(b.inYMD));
    if (missing.length > 0) {
      additionsByEmp.set(empId, missing);
    }
  });

  const pushMissingBioRow = (empId, bio) => {
    const newRow = Array(headerLen).fill("");
    if (colMap.empNo !== -1) newRow[colMap.empNo] = empId;
    if (colMap.inDate !== -1) newRow[colMap.inDate] = bio.inDateDisplay;
    if (colMap.inTime !== -1) newRow[colMap.inTime] = bio.inTimeDisplay;
    if (colMap.outTime !== -1) newRow[colMap.outTime] = bio.outTimeDisplay;
    if (colMap.outDate !== -1) newRow[colMap.outDate] = bio.outDateDisplay;

    const addedIdx = newAoa.length;
    newAoa.push(newRow);
    newRowColors.set(addedIdx, "pink");
    stats.addedNewPink++;
    stats.details.push({
      empId,
      date: bio.inDateDisplay,
      type: "added",
      inTime: bio.inTimeDisplay,
      outTime: bio.outTimeDisplay,
      outDate: bio.outDateDisplay
    });
  };

  const newAoa = [];
  const newRowColors = new Map();
  let insertSeenEmp = "";

  for (let r = 0; r < aoa.length; r++) {
    if (r <= headerRowIndex) {
      newAoa.push(aoa[r]);
      continue;
    }

    const row = aoa[r] || [];
    const rawEmp = colMap.empNo !== -1 ? String(row[colMap.empNo] ?? "").trim() : "";
    const cleanedEmp = rawEmp.replace(/^ID\s*:?\s*/i, "").trim();
    const empId = cleanedEmp && cleanedEmp !== "-" ? cleanedEmp : insertSeenEmp;
    if (cleanedEmp && cleanedEmp !== "-") insertSeenEmp = cleanedEmp;

    const rowInYMD = colMap.inDate !== -1 ? normalizeDateToYMD(row[colMap.inDate]) : null;

    // Insert any missing dates for this employee that come BEFORE this row's date
    if (empId && rowInYMD && additionsByEmp.has(empId)) {
      const queue = additionsByEmp.get(empId);
      while (queue.length > 0 && queue[0].inYMD < rowInYMD) {
        pushMissingBioRow(empId, queue.shift());
      }
      if (queue.length === 0) additionsByEmp.delete(empId);
    }

    const targetIdx = newAoa.length;
    newAoa.push(row);
    if (rowColors.has(r)) {
      newRowColors.set(targetIdx, rowColors.get(r));
    }

    // After the last existing row of this employee, append any remaining missing dates (> last row date)
    for (const [eId, lastR] of lastRowByEmp.entries()) {
      if (lastR === r && additionsByEmp.has(eId)) {
        const remaining = additionsByEmp.get(eId);
        remaining.forEach((bio) => pushMissingBioRow(eId, bio));
        additionsByEmp.delete(eId);
      }
    }
  }

  // 5. Create styled worksheet
  const outWs = XLSX.utils.aoa_to_sheet(newAoa);
  if (ws["!cols"]) {
    outWs["!cols"] = ws["!cols"];
  } else {
    outWs["!cols"] = Array.from({ length: headerLen }, () => ({ wch: 14 }));
  }

  const targetCols = [colMap.inDate, colMap.inTime, colMap.outTime, colMap.outDate].filter((c) => c !== -1);
  const YELLOW_FILL = { patternType: "solid", fgColor: { rgb: "FFFF00" } };
  const PINK_FILL = { patternType: "solid", fgColor: { rgb: "FFC0CB" } };

  newRowColors.forEach((color, rowIdx) => {
    const fill = color === "yellow" ? YELLOW_FILL : PINK_FILL;
    targetCols.forEach((colIdx) => {
      const cellRef = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
      if (!outWs[cellRef]) {
        outWs[cellRef] = { t: "s", v: "" };
      }
      outWs[cellRef].s = {
        ...(outWs[cellRef].s || {}),
        fill,
        font: {
          name: "Arial",
          sz: 10,
          color: { rgb: "000000" }
        },
        alignment: {
          horizontal: "center",
          vertical: "center"
        }
      };
    });
  });

  const outWb = XLSX.utils.book_new();
  workbook.SheetNames.forEach((name) => {
    if (name === sheetName) {
      XLSX.utils.book_append_sheet(outWb, outWs, name);
    } else {
      XLSX.utils.book_append_sheet(outWb, workbook.Sheets[name], name);
    }
  });

  // 6. Build Categorized View sheet (Yellow first, Pink second)
  const yellowDetails = stats.details.filter((d) => d.type === "matched");
  const pinkDetails = stats.details.filter((d) => d.type !== "matched");

  const catAoa = [];
  const catRowMeta = []; // { rowIdx, kind: "section-yellow" | "section-pink" | "header" | "yellow" | "pink" }

  // Yellow Section
  catRowMeta.push({ rowIdx: catAoa.length, kind: "section-yellow" });
  catAoa.push([`MATCHED RECORDS (YELLOW) - ${yellowDetails.length}`, "", "", "", "", ""]);
  catRowMeta.push({ rowIdx: catAoa.length, kind: "header" });
  catAoa.push(["Emp No", "In Date", "In Time", "Out Time", "Out Date", "Category"]);
  if (yellowDetails.length === 0) {
    catAoa.push(["No matched records", "", "", "", "", ""]);
  } else {
    yellowDetails.forEach((d) => {
      catRowMeta.push({ rowIdx: catAoa.length, kind: "yellow" });
      catAoa.push([d.empId, d.date, d.inTime, d.outTime, d.outDate, "Matched (Yellow)"]);
    });
  }

  // Blank spacer
  catAoa.push(["", "", "", "", "", ""]);

  // Pink Section
  catRowMeta.push({ rowIdx: catAoa.length, kind: "section-pink" });
  catAoa.push([`MISSING / AUTO-FILLED RECORDS (PINK) - ${pinkDetails.length}`, "", "", "", "", ""]);
  catRowMeta.push({ rowIdx: catAoa.length, kind: "header" });
  catAoa.push(["Emp No", "In Date", "In Time", "Out Time", "Out Date", "Category"]);
  if (pinkDetails.length === 0) {
    catAoa.push(["No missing/filled records", "", "", "", "", ""]);
  } else {
    pinkDetails.forEach((d) => {
      catRowMeta.push({ rowIdx: catAoa.length, kind: "pink" });
      catAoa.push([
        d.empId,
        d.date,
        d.inTime,
        d.outTime,
        d.outDate,
        d.type === "filled" ? "Filled (Pink)" : "Added (Pink)"
      ]);
    });
  }

  const catWs = XLSX.utils.aoa_to_sheet(catAoa);
  catWs["!cols"] = [
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 20 }
  ];

  catRowMeta.forEach(({ rowIdx, kind }) => {
    if (kind === "section-yellow" || kind === "section-pink") {
      const fill = kind === "section-yellow" ? YELLOW_FILL : PINK_FILL;
      for (let c = 0; c < 6; c++) {
        const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
        if (!catWs[ref]) catWs[ref] = { t: "s", v: "" };
        catWs[ref].s = {
          fill,
          font: { name: "Arial", sz: 11, bold: true, color: { rgb: "000000" } },
          alignment: { horizontal: "left", vertical: "center" }
        };
      }
    } else if (kind === "header") {
      for (let c = 0; c < 6; c++) {
        const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
        if (!catWs[ref]) catWs[ref] = { t: "s", v: "" };
        catWs[ref].s = {
          fill: { patternType: "solid", fgColor: { rgb: "E5E7EB" } },
          font: { name: "Arial", sz: 10, bold: true, color: { rgb: "111827" } },
          alignment: { horizontal: "center", vertical: "center" }
        };
      }
    } else if (kind === "yellow" || kind === "pink") {
      const fill = kind === "yellow" ? YELLOW_FILL : PINK_FILL;
      for (let c = 1; c <= 4; c++) {
        const ref = XLSX.utils.encode_cell({ r: rowIdx, c });
        if (!catWs[ref]) catWs[ref] = { t: "s", v: "" };
        catWs[ref].s = {
          fill,
          font: { name: "Arial", sz: 10, color: { rgb: "000000" } },
          alignment: { horizontal: "center", vertical: "center" }
        };
      }
    }
  });

  const catSheetName = outWb.SheetNames.includes("Categorized View") ? "Categorized_Summary" : "Categorized View";
  XLSX.utils.book_append_sheet(outWb, catWs, catSheetName);

  return {
    outWorkbook: outWb,
    stats
  };
}

