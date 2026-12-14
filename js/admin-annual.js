/* ==========================================================================
   CSPD Smart Eval — Annual Overview Dashboard (Academic / Fiscal Year),
   Monthly & Organizer Charts, Annual Excel/CSV Export & A4 Print Summary
   ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์
   ========================================================================== */

(function (global) {
  "use strict";

  const { CONFIG, THAI_MONTHS_SHORT, sb, State, Utils } = global.CSPD;
  const {
    $,
    escapeHtml,
    formatNum,
    formatInt,
    formatThaiDate,
    formatThaiDateTime,
    deriveThaiYears,
    scoreToPercent,
    interpretScore
  } = Utils;

  let isInitialized = false;
  let monthlyChartInstance = null;
  let organizerChartInstance = null;
  let cachedAnnualRpcSpec = undefined;
  let resolvedResponsesTable = null;
  let resolvedAnswersInfo = null;

  const PASTEL_COLORS = [
    "rgba(139, 92, 246, 0.85)",
    "rgba(236, 72, 153, 0.80)",
    "rgba(167, 139, 250, 0.85)",
    "rgba(244, 114, 182, 0.82)",
    "rgba(124, 58, 237, 0.78)",
    "rgba(192, 132, 252, 0.85)",
    "rgba(219, 39, 119, 0.75)",
    "rgba(99, 102, 241, 0.80)"
  ];

  // =========================================================================
  // Helpers
  // =========================================================================
  function getActCode(act) {
    return (act && (act.code || act.activity_code)) || "-";
  }

  function getActOrganizer(act) {
    return (act && (act.organizer || act.organizer_unit || act.organization || act.department)) || "ไม่ระบุหน่วยงาน";
  }

  function getActDate(act) {
    return (act && (act.event_date || act.activity_date || act.date)) || "";
  }

  function isActOpen(act) {
    if (!act) return false;
    if (typeof act.is_open === "boolean") return act.is_open;
    if (typeof act.status === "string") return act.status.toLowerCase() === "open";
    return true;
  }

  function getActYearByType(act, yearType) {
    if (!act) return null;
    const raw = yearType === "fiscal" ? act.fiscal_year : act.academic_year;
    if (raw && Number.isFinite(Number(raw))) return Number(raw);
    const d = getActDate(act);
    if (!d) return null;
    const derived = deriveThaiYears(d);
    return yearType === "fiscal" ? derived.fiscalYear : derived.academicYear;
  }

  function getPeriodLabel(yearType, year) {
    return `${yearType === "fiscal" ? "ปีงบประมาณ" : "ปีการศึกษา"} ${year}`;
  }

  async function fetchAllPaginated(buildQuery, pageSize = 1000) {
    const rows = [];
    let from = 0;
    while (true) {
      const to = from + pageSize - 1;
      const { data, error } = await buildQuery().range(from, to);
      if (error) throw error;
      if (!Array.isArray(data) || data.length === 0) break;
      rows.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return rows;
  }

  function extractScore(ans) {
    if (!ans || typeof ans !== "object") return null;
    const raw =
      ans.rating_value ??
      ans.score ??
      ans.rating ??
      ans.score_value ??
      ans.numeric_value ??
      ans.answer_rating;
    if (raw === null || raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
  }

  function getOrderedMonths(yearType) {
    if (yearType === "fiscal") {
      return [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    }
    return [6, 7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5];
  }

  async function discoverAnnualRpcSpec() {
    if (cachedAnnualRpcSpec !== undefined) return cachedAnnualRpcSpec;
    try {
      const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/`, {
        method: "GET",
        headers: {
          apikey: CONFIG.SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${CONFIG.SUPABASE_PUBLISHABLE_KEY}`,
          Accept: "application/openapi+json"
        }
      });
      if (!res.ok) {
        cachedAnnualRpcSpec = null;
        return null;
      }
      const spec = await res.json();
      const paths = (spec && spec.paths) || {};
      const rpcPath = paths["/rpc/get_annual_overview"] ? "/rpc/get_annual_overview" : null;
      if (!rpcPath || !paths[rpcPath] || !paths[rpcPath].post) {
        cachedAnnualRpcSpec = null;
        return null;
      }
      const bodyParam = (paths[rpcPath].post.parameters || []).find((p) => p.in === "body" && p.schema);
      const props = (bodyParam && bodyParam.schema && bodyParam.schema.properties) || {};
      cachedAnnualRpcSpec = {
        rpcName: "get_annual_overview",
        paramNames: Object.keys(props)
      };
      return cachedAnnualRpcSpec;
    } catch (_) {
      cachedAnnualRpcSpec = null;
      return null;
    }
  }

  async function resolveResponsesTable() {
    if (resolvedResponsesTable) return resolvedResponsesTable;
    const candidates = ["responses", "evaluation_responses"];
    for (const tbl of candidates) {
      const probe = await sb.from(tbl).select("id, activity_id").limit(1);
      if (!probe.error) {
        resolvedResponsesTable = tbl;
        return tbl;
      }
    }
    throw new Error("ไม่พบตารางเก็บข้อมูลผู้ตอบแบบประเมิน (responses)");
  }

  async function resolveAnswersTable() {
    if (resolvedAnswersInfo) return resolvedAnswersInfo;
    // ตรวจตาราง response_answers เป็นลำดับแรกตามโครงสร้าง Supabase
    const candidates = ["response_answers", "evaluation_answers", "answers"];
    for (const tbl of candidates) {
      const probe = await sb.from(tbl).select("*").limit(1);
      if (!probe.error) {
        const sample = Array.isArray(probe.data) && probe.data.length > 0 ? probe.data[0] : null;
        resolvedAnswersInfo = {
          table: tbl,
          hasActivityId: Boolean(sample && Object.prototype.hasOwnProperty.call(sample, "activity_id"))
        };
        return resolvedAnswersInfo;
      }
    }
    throw new Error("ไม่พบตารางเก็บคำตอบแบบประเมิน (response_answers)");
  }

  // =========================================================================
  // AdminAnnual Module
  // =========================================================================
  const AdminAnnual = {
    init() {
      if (isInitialized) return;
      isInitialized = true;

      const typeSel = $("annual-year-type");
      if (typeSel) {
        typeSel.addEventListener("change", () => {
          AdminAnnual.populateYearDropdown();
          AdminAnnual.loadAnnualOverview(false);
        });
      }

      const yearSel = $("annual-year-select");
      if (yearSel) {
        yearSel.addEventListener("change", () => AdminAnnual.loadAnnualOverview(false));
      }

      const refreshBtn = $("btn-refresh-annual");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => AdminAnnual.loadAnnualOverview(true));
      }

      const xlsxBtn = $("btn-annual-export-xlsx");
      if (xlsxBtn) {
        xlsxBtn.addEventListener("click", () => AdminAnnual.exportAnnualExcel());
      }

      const csvBtn = $("btn-annual-export-csv");
      if (csvBtn) {
        csvBtn.addEventListener("click", () => AdminAnnual.exportAnnualCsv());
      }

      const printBtn = $("btn-annual-print-a4");
      if (printBtn) {
        printBtn.addEventListener("click", () => AdminAnnual.printAnnualA4());
      }
    },

    async openTab() {
      if (!State.adminActivities.length && global.CSPD.AdminActivities) {
        await global.CSPD.AdminActivities.loadAdminActivities(false);
      }
      AdminAnnual.populateYearDropdown();
      await AdminAnnual.loadAnnualOverview(false);
    },

    populateYearDropdown() {
      const typeSel = $("annual-year-type");
      const yearSel = $("annual-year-select");
      if (!yearSel) return;

      const yearType = typeSel ? typeSel.value : "academic";
      const prevVal = yearSel.value;

      const defaults = deriveThaiYears();
      const defaultYear = yearType === "fiscal" ? defaults.fiscalYear : defaults.academicYear;

      const yearSet = new Set();
      (State.adminActivities || []).forEach((a) => {
        const y = getActYearByType(a, yearType);
        if (Number.isFinite(y) && y > 2400) yearSet.add(y);
      });
      if (!yearSet.size) yearSet.add(defaultYear);

      const sortedYears = Array.from(yearSet).sort((a, b) => b - a);
      const prefix = yearType === "fiscal" ? "ปีงบประมาณ" : "ปีการศึกษา";

      yearSel.innerHTML = sortedYears
        .map((y) => `<option value="${y}">${prefix} ${y}</option>`)
        .join("");

      if (prevVal && sortedYears.map(String).includes(String(prevVal))) {
        yearSel.value = prevVal;
      } else {
        yearSel.value = String(sortedYears[0]);
      }
    },

    showEmptyState(message) {
      const loadEl = $("annual-loading-state");
      const emptyEl = $("annual-empty-state");
      const contentEl = $("annual-content");
      if (loadEl) loadEl.classList.add("hidden");
      if (contentEl) contentEl.classList.add("hidden");
      if (emptyEl) {
        emptyEl.classList.remove("hidden");
        const p = emptyEl.querySelector("p");
        if (p && message) p.textContent = message;
      }
    },

    // =======================================================================
    // โหลดข้อมูลภาพรวมรายปี (ตรวจ RPC อัตโนมัติ พร้อม Fallback ผ่านตารางจริง)
    // =======================================================================
    async loadAnnualOverview(showToastOnDone = false) {
      if (!sb) return;

      const typeSel = $("annual-year-type");
      const yearSel = $("annual-year-select");
      const yearType = typeSel ? typeSel.value : "academic";
      const year = Number(yearSel ? yearSel.value : deriveThaiYears().academicYear);

      const loadEl = $("annual-loading-state");
      const emptyEl = $("annual-empty-state");
      const contentEl = $("annual-content");

      if (emptyEl) emptyEl.classList.add("hidden");
      if (contentEl) contentEl.classList.add("hidden");
      if (loadEl) loadEl.classList.remove("hidden");

      try {
        let annualData = await AdminAnnual.tryFetchFromRpc(yearType, year);
        if (!annualData) {
          annualData = await AdminAnnual.fetchAnnualFallback(yearType, year);
        }

        State.currentAnnual = annualData;

        if (!annualData.activities.length) {
          AdminAnnual.showEmptyState(`ยังไม่มีกิจกรรมใน${getPeriodLabel(yearType, year)}`);
          return;
        }

        if (loadEl) loadEl.classList.add("hidden");
        if (contentEl) contentEl.classList.remove("hidden");

        AdminAnnual.renderAnnualDashboard();

        if (showToastOnDone) {
          Utils.showToast(`อัปเดตภาพรวม${getPeriodLabel(yearType, year)}เรียบร้อยแล้ว`, "success");
        }
      } catch (err) {
        console.error("Load annual overview error:", err);
        AdminAnnual.showEmptyState(`โหลดข้อมูลภาพรวมไม่สำเร็จ: ${err.message || err}`);
        Utils.showToast(`โหลดภาพรวมรายปีไม่สำเร็จ: ${err.message || err}`, "error");
      }
    },

    async tryFetchFromRpc(yearType, year) {
      const rpcSpec = await discoverAnnualRpcSpec();
      if (!rpcSpec || !rpcSpec.paramNames) return null;

      const args = {};
      rpcSpec.paramNames.forEach((rawName) => {
        const key = String(rawName).toLowerCase();
        if (/type|mode|kind|basis/.test(key)) {
          args[rawName] = yearType;
        } else if (/academic/.test(key)) {
          args[rawName] = yearType === "academic" ? year : null;
        } else if (/fiscal/.test(key)) {
          args[rawName] = yearType === "fiscal" ? year : null;
        } else if (/year/.test(key)) {
          args[rawName] = year;
        } else {
          args[rawName] = null;
        }
      });

      const res = await sb.rpc(rpcSpec.rpcName, args);
      if (res.error || !res.data) return null;
      return AdminAnnual.normalizeRpcPayload(res.data, yearType, year);
    },

    normalizeRpcPayload(raw, yearType, year) {
      let actRows = null;
      if (Array.isArray(raw)) {
        actRows = raw;
      } else if (raw && typeof raw === "object") {
        if (Array.isArray(raw.activities)) actRows = raw.activities;
        else if (Array.isArray(raw.items)) actRows = raw.items;
      }

      if (!Array.isArray(actRows)) return null;

      const normalizedActivities = actRows.map((a) => {
        const responseCount = Number(a.response_count ?? a.responses_count ?? a.total_responses ?? 0);
        const avgScore = Number(a.avg_score ?? a.mean_score ?? a.average_score ?? 0);
        const targetCount = Number(a.target_count ?? 0);
        return {
          id: a.id || a.activity_id,
          activity_code: getActCode(a),
          title: a.title || "-",
          organizer: getActOrganizer(a),
          event_date: getActDate(a),
          is_open: isActOpen(a),
          target_count: targetCount,
          response_count: responseCount,
          avg_score: Number.isFinite(avgScore) ? avgScore : 0,
          percent: scoreToPercent(avgScore),
          level: interpretScore(avgScore),
          kpi_passed: responseCount > 0 && avgScore >= CONFIG.DEFAULT_KPI_PASS_SCORE
        };
      });

      return AdminAnnual.buildAggregatesFromActivities(normalizedActivities, yearType, year);
    },

    async fetchAnnualFallback(yearType, year) {
      const { data: allActs, error: actErr } = await sb.from("activities").select("*");
      if (actErr) throw actErr;

      const actList = (allActs || [])
        .filter((a) => getActYearByType(a, yearType) === year)
        .sort((a, b) => String(getActDate(b)).localeCompare(String(getActDate(a))));

      if (!actList.length) {
        return AdminAnnual.buildAggregatesFromActivities([], yearType, year);
      }

      const actIds = actList.map((a) => a.id);

      // 1) ดึง responses ของกิจกรรมในปีที่เลือก
      const respTable = await resolveResponsesTable();
      const responses = await fetchAllPaginated(() =>
        sb.from(respTable).select("id, activity_id").in("activity_id", actIds)
      );

      const respCountMap = new Map();
      const respToActMap = new Map();
      responses.forEach((r) => {
        const aid = String(r.activity_id);
        respCountMap.set(aid, (respCountMap.get(aid) || 0) + 1);
        respToActMap.set(String(r.id), aid);
      });

      // 2) ดึงคะแนน rating จากตาราง response_answers (ใช้ select("*") เพื่อรองรับทุกชื่อคอลัมน์)
      const scoreSumMap = new Map();
      const scoreCountMap = new Map();

      if (responses.length > 0) {
        const ansInfo = await resolveAnswersTable();

        if (ansInfo.hasActivityId) {
          const ansRows = await fetchAllPaginated(() =>
            sb.from(ansInfo.table).select("*").in("activity_id", actIds)
          );
          ansRows.forEach((ans) => {
            const sc = extractScore(ans);
            if (sc === null) return;
            const aid = String(ans.activity_id || respToActMap.get(String(ans.response_id)) || "");
            if (!aid) return;
            scoreSumMap.set(aid, (scoreSumMap.get(aid) || 0) + sc);
            scoreCountMap.set(aid, (scoreCountMap.get(aid) || 0) + 1);
          });
        } else {
          const respIds = responses.map((r) => r.id);
          const chunkSize = 150;
          for (let i = 0; i < respIds.length; i += chunkSize) {
            const chunk = respIds.slice(i, i + chunkSize);
            const rows = await fetchAllPaginated(() =>
              sb.from(ansInfo.table).select("*").in("response_id", chunk)
            );
            rows.forEach((ans) => {
              const sc = extractScore(ans);
              if (sc === null) return;
              const aid = respToActMap.get(String(ans.response_id));
              if (!aid) return;
              scoreSumMap.set(aid, (scoreSumMap.get(aid) || 0) + sc);
              scoreCountMap.set(aid, (scoreCountMap.get(aid) || 0) + 1);
            });
          }
        }
      }

      const normalized = actList.map((a) => {
        const aid = String(a.id);
        const rc = respCountMap.get(aid) || 0;
        const scCount = scoreCountMap.get(aid) || 0;
        const avg = scCount > 0 ? (scoreSumMap.get(aid) || 0) / scCount : 0;
        return {
          id: a.id,
          activity_code: getActCode(a),
          title: a.title || "-",
          organizer: getActOrganizer(a),
          event_date: getActDate(a),
          is_open: isActOpen(a),
          target_count: Number(a.target_count || 0),
          response_count: rc,
          avg_score: avg,
          percent: scoreToPercent(avg),
          level: interpretScore(avg),
          kpi_passed: rc > 0 && avg >= CONFIG.DEFAULT_KPI_PASS_SCORE
        };
      });

      return AdminAnnual.buildAggregatesFromActivities(normalized, yearType, year);
    },

    buildAggregatesFromActivities(activities, yearType, year) {
      const totalActivities = activities.length;
      const openActivities = activities.filter((a) => a.is_open).length;
      const evaluatedActivities = activities.filter((a) => a.response_count > 0);
      const totalResponses = activities.reduce((acc, a) => acc + a.response_count, 0);
      const avgResponsesPerAct = totalActivities > 0 ? totalResponses / totalActivities : 0;

      // คะแนนเฉลี่ยรายปีแบบถ่วงน้ำหนักตามจำนวนผู้ตอบ (Weighted Mean)
      let weightedSum = 0;
      let weightedCount = 0;
      evaluatedActivities.forEach((a) => {
        if (a.avg_score > 0 && a.response_count > 0) {
          weightedSum += a.avg_score * a.response_count;
          weightedCount += a.response_count;
        }
      });
      const annualMean = weightedCount > 0 ? weightedSum / weightedCount : 0;
      const annualPercent = scoreToPercent(annualMean);
      const annualLevel = interpretScore(annualMean);

      const kpiPassedCount = evaluatedActivities.filter((a) => a.kpi_passed).length;
      const kpiPassRate = evaluatedActivities.length > 0 ? (kpiPassedCount / evaluatedActivities.length) * 100 : 0;

      // สรุปรายเดือน
      const monthOrder = getOrderedMonths(yearType);
      const monthBucket = new Map();
      monthOrder.forEach((m) => {
        monthBucket.set(m, {
          monthNum: m,
          label: THAI_MONTHS_SHORT[m - 1],
          activityCount: 0,
          responses: 0,
          weightedSum: 0,
          weightedCount: 0
        });
      });

      activities.forEach((a) => {
        if (!a.event_date) return;
        const parts = String(a.event_date).slice(0, 10).split("-");
        const m = parseInt(parts[1], 10);
        if (!monthBucket.has(m)) return;
        const b = monthBucket.get(m);
        b.activityCount += 1;
        b.responses += a.response_count;
        if (a.response_count > 0 && a.avg_score > 0) {
          b.weightedSum += a.avg_score * a.response_count;
          b.weightedCount += a.response_count;
        }
      });

      const monthly = monthOrder.map((m) => {
        const b = monthBucket.get(m);
        return {
          monthNum: b.monthNum,
          label: b.label,
          activityCount: b.activityCount,
          responses: b.responses,
          avgScore: b.weightedCount > 0 ? b.weightedSum / b.weightedCount : null
        };
      });

      // สรุปรายหน่วยงานผู้จัด
      const orgMap = new Map();
      activities.forEach((a) => {
        const org = a.organizer || "ไม่ระบุหน่วยงาน";
        if (!orgMap.has(org)) {
          orgMap.set(org, {
            organizer: org,
            activityCount: 0,
            responses: 0,
            weightedSum: 0,
            weightedCount: 0,
            kpiPassed: 0,
            evaluatedCount: 0
          });
        }
        const o = orgMap.get(org);
        o.activityCount += 1;
        o.responses += a.response_count;
        if (a.response_count > 0) {
          o.evaluatedCount += 1;
          if (a.kpi_passed) o.kpiPassed += 1;
          if (a.avg_score > 0) {
            o.weightedSum += a.avg_score * a.response_count;
            o.weightedCount += a.response_count;
          }
        }
      });

      const organizers = Array.from(orgMap.values())
        .map((o) => {
          const avgScore = o.weightedCount > 0 ? o.weightedSum / o.weightedCount : 0;
          return {
            ...o,
            avgScore,
            percent: scoreToPercent(avgScore),
            level: interpretScore(avgScore)
          };
        })
        .sort((a, b) => b.responses - a.responses || b.activityCount - a.activityCount);

      return {
        yearType,
        year,
        periodLabel: getPeriodLabel(yearType, year),
        totalActivities,
        openActivities,
        evaluatedCount: evaluatedActivities.length,
        totalResponses,
        avgResponsesPerAct,
        annualMean,
        annualPercent,
        annualLevel,
        kpiPassedCount,
        kpiPassRate,
        monthly,
        organizers,
        activities
      };
    },

    // =======================================================================
    // เรนเดอร์ Dashboard รายปี
    // =======================================================================
    renderAnnualDashboard() {
      const d = State.currentAnnual;
      if (!d) return;

      const badge = $("annual-period-badge");
      if (badge) badge.textContent = d.periodLabel;

      $("annual-kpi-activities").textContent = `${formatInt(d.totalActivities)} โครงการ`;
      $("annual-kpi-activities-sub").textContent = `เปิดรับ ${formatInt(d.openActivities)} • ปิดรับ ${formatInt(
        d.totalActivities - d.openActivities
      )} โครงการ`;

      $("annual-kpi-responses").textContent = `${formatInt(d.totalResponses)} คน`;
      $("annual-kpi-responses-sub").textContent = `เฉลี่ย ${formatNum(d.avgResponsesPerAct, 1)} คน / กิจกรรม`;

      $("annual-kpi-mean").textContent = d.annualMean > 0 ? `${formatNum(d.annualMean)} / 5` : "-";
      $("annual-kpi-mean-sub").textContent =
        d.annualMean > 0
          ? `คิดเป็นร้อยละ ${formatNum(d.annualPercent)}% (ระดับ${d.annualLevel.label})`
          : "ยังไม่มีคะแนนประเมิน";

      $("annual-kpi-pass").textContent =
        d.evaluatedCount > 0 ? `${formatNum(d.kpiPassRate, 1)}%` : "-";
      $("annual-kpi-pass-sub").textContent =
        d.evaluatedCount > 0
          ? `ผ่านเกณฑ์ ${formatInt(d.kpiPassedCount)} จาก ${formatInt(d.evaluatedCount)} กิจกรรมที่มีผู้ตอบ (≥ ${CONFIG.DEFAULT_KPI_PASS_SCORE})`
          : "ยังไม่มีกิจกรรมที่มีผู้ตอบ";

      AdminAnnual.renderMonthlyChart();
      AdminAnnual.renderOrganizerChart();
      AdminAnnual.renderOrganizerTable();
      AdminAnnual.renderActivitiesTable();
    },

    renderMonthlyChart() {
      const d = State.currentAnnual;
      const canvas = $("annual-chart-monthly");
      if (!canvas || !d || typeof global.Chart !== "function") return;

      if (monthlyChartInstance) {
        monthlyChartInstance.destroy();
        monthlyChartInstance = null;
      }

      monthlyChartInstance = new global.Chart(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: d.monthly.map((m) => m.label),
          datasets: [
            {
              type: "bar",
              label: "ผู้ตอบแบบประเมิน (คน)",
              data: d.monthly.map((m) => m.responses),
              backgroundColor: "rgba(167, 139, 250, 0.78)",
              borderRadius: 8,
              yAxisID: "y",
              order: 2
            },
            {
              type: "line",
              label: "คะแนนเฉลี่ย (x̄)",
              data: d.monthly.map((m) => (m.avgScore !== null ? Number(m.avgScore.toFixed(2)) : null)),
              borderColor: "#db2777",
              backgroundColor: "#ec4899",
              borderWidth: 2.5,
              tension: 0.3,
              spanGaps: true,
              pointRadius: 4,
              yAxisID: "y1",
              order: 1
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: "index", intersect: false },
          plugins: {
            legend: {
              position: "bottom",
              labels: { font: { family: "Noto Sans Thai", size: 12 }, boxWidth: 12 }
            },
            tooltip: {
              callbacks: {
                afterTitle(items) {
                  const idx = items[0] ? items[0].dataIndex : 0;
                  const m = d.monthly[idx];
                  return m ? `จัดกิจกรรม ${formatInt(m.activityCount)} โครงการ` : "";
                }
              }
            }
          },
          scales: {
            y: {
              type: "linear",
              position: "left",
              beginAtZero: true,
              ticks: { precision: 0, font: { family: "Noto Sans Thai" } },
              grid: { color: "rgba(237, 233, 254, 0.8)" },
              title: { display: true, text: "จำนวนผู้ตอบ (คน)", font: { family: "Noto Sans Thai", size: 11 } }
            },
            y1: {
              type: "linear",
              position: "right",
              min: 0,
              max: 5,
              ticks: { stepSize: 1, font: { family: "Noto Sans Thai" } },
              grid: { drawOnChartArea: false },
              title: { display: true, text: "ค่าเฉลี่ย (x̄)", font: { family: "Noto Sans Thai", size: 11 } }
            },
            x: {
              ticks: { font: { family: "Noto Sans Thai", weight: "600" } },
              grid: { display: false }
            }
          }
        }
      });
    },

    renderOrganizerChart() {
      const d = State.currentAnnual;
      const canvas = $("annual-chart-organizers");
      if (!canvas || !d || typeof global.Chart !== "function") return;

      if (organizerChartInstance) {
        organizerChartInstance.destroy();
        organizerChartInstance = null;
      }

      const top8 = d.organizers.slice(0, 8);
      organizerChartInstance = new global.Chart(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: top8.map((o) => (o.organizer.length > 26 ? `${o.organizer.slice(0, 26)}…` : o.organizer)),
          datasets: [
            {
              label: "จำนวนผู้ตอบสะสม (คน)",
              data: top8.map((o) => o.responses),
              backgroundColor: top8.map((_, idx) => PASTEL_COLORS[idx % PASTEL_COLORS.length]),
              borderRadius: 8
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: "y",
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title(items) {
                  const idx = items[0] ? items[0].dataIndex : 0;
                  return top8[idx] ? top8[idx].organizer : "";
                },
                label(ctx) {
                  const o = top8[ctx.dataIndex];
                  return o
                    ? ` ผู้ตอบ ${formatInt(o.responses)} คน | ${formatInt(o.activityCount)} กิจกรรม | เฉลี่ย ${formatNum(o.avgScore)}`
                    : "";
                }
              }
            }
          },
          scales: {
            x: { beginAtZero: true, ticks: { precision: 0, font: { family: "Noto Sans Thai" } } },
            y: { ticks: { font: { family: "Noto Sans Thai", size: 11 } }, grid: { display: false } }
          }
        }
      });
    },

    renderOrganizerTable() {
      const d = State.currentAnnual;
      const tbody = $("annual-org-tbody");
      if (!tbody || !d) return;

      tbody.innerHTML = d.organizers
        .map(
          (o, idx) => `
            <tr class="border-b border-violet-50 hover:bg-violet-50/30 text-sm">
              <td class="py-3 px-3 text-center font-semibold text-violet-700">${idx + 1}</td>
              <td class="py-3 px-4 font-medium text-slate-800">${escapeHtml(o.organizer)}</td>
              <td class="py-3 px-3 text-center text-slate-700">${formatInt(o.activityCount)}</td>
              <td class="py-3 px-3 text-center font-semibold text-pink-700">${formatInt(o.responses)}</td>
              <td class="py-3 px-3 text-center font-bold text-violet-800">${o.avgScore > 0 ? formatNum(o.avgScore) : "-"}</td>
              <td class="py-3 px-3 text-center text-slate-700">${o.avgScore > 0 ? `${formatNum(o.percent)}%` : "-"}</td>
              <td class="py-3 px-3 text-center">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold border ${o.level.badgeClass}">
                  ${escapeHtml(o.level.label)}
                </span>
              </td>
            </tr>
          `
        )
        .join("");
    },

    renderActivitiesTable() {
      const d = State.currentAnnual;
      const tbody = $("annual-activities-tbody");
      if (!tbody || !d) return;

      tbody.innerHTML = d.activities
        .map((a) => {
          const kpiBadge =
            a.response_count === 0
              ? `<span class="px-2.5 py-0.5 rounded-full text-xs bg-slate-100 text-slate-500">รอผู้ตอบ</span>`
              : a.kpi_passed
              ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ ผ่าน</span>`
              : `<span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">ไม่ผ่าน</span>`;

          return `
            <tr class="border-b border-violet-50 hover:bg-violet-50/30 text-xs sm:text-sm">
              <td class="py-3 px-3 font-medium text-violet-700 whitespace-nowrap">${escapeHtml(a.activity_code)}</td>
              <td class="py-3 px-4">
                <div class="font-semibold text-slate-800">${escapeHtml(a.title)}</div>
                <div class="text-xs text-slate-500 mt-0.5">${escapeHtml(a.organizer)}</div>
              </td>
              <td class="py-3 px-3 text-slate-600 whitespace-nowrap">${escapeHtml(formatThaiDate(a.event_date))}</td>
              <td class="py-3 px-3 text-center font-semibold text-slate-700">${formatInt(a.response_count)}</td>
              <td class="py-3 px-3 text-center font-bold text-violet-800">${a.avg_score > 0 ? formatNum(a.avg_score) : "-"}</td>
              <td class="py-3 px-3 text-center text-slate-700">${a.avg_score > 0 ? `${formatNum(a.percent)}%` : "-"}</td>
              <td class="py-3 px-3 text-center">${kpiBadge}</td>
              <td class="py-3 px-3 text-right whitespace-nowrap">
                <button
                  type="button"
                  data-annual-open-report="${escapeHtml(a.id)}"
                  class="btn-soft px-3 py-1.5 text-xs"
                >ดูรายงาน →</button>
              </td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("[data-annual-open-report]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const actId = btn.getAttribute("data-annual-open-report");
          if (global.CSPD.AdminActivities && global.CSPD.AdminReport) {
            global.CSPD.AdminActivities.switchTab("report");
            global.CSPD.AdminReport.selectAndLoadActivity(actId);
          }
        });
      });
    },

    // =======================================================================
    // Export Excel รายปี (.xlsx แยก 3 ชีต)
    // =======================================================================
    exportAnnualExcel() {
      const d = State.currentAnnual;
      if (!d) return;
      if (typeof global.XLSX === "undefined") {
        Utils.showToast("ไม่พบไลบรารี SheetJS สำหรับส่งออก Excel", "error");
        return;
      }

      const wb = global.XLSX.utils.book_new();

      const sheet1 = [
        [CONFIG.ORG_NAME],
        [`รายงานสรุปภาพรวมผลการประเมินกิจกรรม ประจำ${d.periodLabel}`],
        ["วันที่ออกรายงาน", formatThaiDateTime(new Date().toISOString())],
        [],
        ["ตัวชี้วัดหลัก", "ผลลัพธ์"],
        ["จำนวนกิจกรรมทั้งหมด (โครงการ)", d.totalActivities],
        ["จำนวนกิจกรรมที่มีผู้ตอบ (โครงการ)", d.evaluatedCount],
        ["ผู้ตอบแบบประเมินสะสม (คน)", d.totalResponses],
        ["เฉลี่ยผู้ตอบต่อกิจกรรม (คน)", Number(formatNum(d.avgResponsesPerAct, 1))],
        ["คะแนนความพึงพอใจเฉลี่ยรายปี (x̄)", Number(formatNum(d.annualMean))],
        ["คิดเป็นร้อยละ (%)", Number(formatNum(d.annualPercent))],
        ["ระดับความพึงพอใจ", d.annualLevel.label],
        [`จำนวนกิจกรรมที่ผ่านเกณฑ์ KPI (≥ ${CONFIG.DEFAULT_KPI_PASS_SCORE})`, d.kpiPassedCount],
        ["อัตราผ่านเกณฑ์ KPI (%)", Number(formatNum(d.kpiPassRate, 1))],
        [],
        ["สรุปรายเดือน", "จำนวนกิจกรรม", "ผู้ตอบ (คน)", "คะแนนเฉลี่ย (x̄)"]
      ];
      d.monthly.forEach((m) => {
        sheet1.push([m.label, m.activityCount, m.responses, m.avgScore !== null ? Number(formatNum(m.avgScore)) : "-"]);
      });
      global.XLSX.utils.book_append_sheet(wb, global.XLSX.utils.aoa_to_sheet(sheet1), "ภาพรวมรายปี");

      const sheet2 = [["ลำดับ", "หน่วยงาน / องค์กรผู้จัด", "จำนวนกิจกรรม", "ผู้ตอบสะสม (คน)", "คะแนนเฉลี่ย (x̄)", "ร้อยละ (%)", "ระดับความพึงพอใจ"]];
      d.organizers.forEach((o, idx) => {
        sheet2.push([
          idx + 1,
          o.organizer,
          o.activityCount,
          o.responses,
          o.avgScore > 0 ? Number(formatNum(o.avgScore)) : "-",
          o.avgScore > 0 ? Number(formatNum(o.percent)) : "-",
          o.level.label
        ]);
      });
      global.XLSX.utils.book_append_sheet(wb, global.XLSX.utils.aoa_to_sheet(sheet2), "สรุปรายหน่วยงาน");

      const sheet3 = [["ลำดับ", "รหัส", "ชื่อกิจกรรม", "หน่วยงานผู้จัด", "วันที่จัด", "ผู้ตอบ (คน)", "ค่าเฉลี่ย (x̄)", "ร้อยละ (%)", "ระดับ", "เกณฑ์ KPI"]];
      d.activities.forEach((a, idx) => {
        sheet3.push([
          idx + 1,
          a.activity_code,
          a.title,
          a.organizer,
          formatThaiDate(a.event_date),
          a.response_count,
          a.avg_score > 0 ? Number(formatNum(a.avg_score)) : "-",
          a.avg_score > 0 ? Number(formatNum(a.percent)) : "-",
          a.level.label,
          a.response_count === 0 ? "รอผู้ตอบ" : a.kpi_passed ? "ผ่าน" : "ไม่ผ่าน"
        ]);
      });
      global.XLSX.utils.book_append_sheet(wb, global.XLSX.utils.aoa_to_sheet(sheet3), "รายการกิจกรรมทั้งหมด");

      const fileName = `CSPD_Annual_${d.yearType}_${d.year}.xlsx`;
      global.XLSX.writeFile(wb, fileName);
      Utils.logAudit("export_annual_excel", "annual", `${d.yearType}_${d.year}`, { file: fileName });
      Utils.showToast(`ส่งออกไฟล์ Excel รายปี (${fileName}) เรียบร้อยแล้ว`, "success");
    },

    // =======================================================================
    // Export CSV (UTF-8 BOM เปิดภาษาไทยใน Excel ได้ทันที)
    // =======================================================================
    exportAnnualCsv() {
      const d = State.currentAnnual;
      if (!d) return;

      const csvEscape = (v) => {
        const str = String(v ?? "");
        if (/[",\n\r]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
        return str;
      };

      const lines = [
        ["ลำดับ", "รหัส", "ชื่อกิจกรรม", "หน่วยงานผู้จัด", "วันที่จัด", "ผู้ตอบ (คน)", "ค่าเฉลี่ย", "ร้อยละ (%)", "ระดับความพึงพอใจ", "เกณฑ์ KPI"]
          .map(csvEscape)
          .join(",")
      ];

      d.activities.forEach((a, idx) => {
        lines.push(
          [
            idx + 1,
            a.activity_code,
            a.title,
            a.organizer,
            formatThaiDate(a.event_date),
            a.response_count,
            a.avg_score > 0 ? formatNum(a.avg_score) : "",
            a.avg_score > 0 ? formatNum(a.percent) : "",
            a.level.label,
            a.response_count === 0 ? "รอผู้ตอบ" : a.kpi_passed ? "ผ่าน" : "ไม่ผ่าน"
          ]
            .map(csvEscape)
            .join(",")
        );
      });

      const bom = "\uFEFF";
      const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const fileName = `CSPD_Annual_${d.yearType}_${d.year}.csv`;
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);

      Utils.logAudit("export_annual_csv", "annual", `${d.yearType}_${d.year}`, { file: fileName });
      Utils.showToast(`ส่งออกไฟล์ CSV (${fileName}) เรียบร้อยแล้ว`, "success");
    },

    // =======================================================================
    // พิมพ์สรุปภาพรวมรายปีขนาด A4 (ฟอนต์ Sarabun ไม่มีส่วนลงนาม)
    // =======================================================================
    printAnnualA4() {
      const d = State.currentAnnual;
      if (!d) return;

      const printWin = window.open("", "_blank", "width=920,height=1000");
      if (!printWin) {
        Utils.showToast("เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปแล้วลองอีกครั้ง", "warning", 5000);
        return;
      }

      const orgRows = d.organizers
        .map(
          (o, idx) => `
            <tr>
              <td style="text-align:center;">${idx + 1}</td>
              <td>${escapeHtml(o.organizer)}</td>
              <td style="text-align:center;">${formatInt(o.activityCount)}</td>
              <td style="text-align:center;">${formatInt(o.responses)}</td>
              <td style="text-align:center; font-weight:700;">${o.avgScore > 0 ? formatNum(o.avgScore) : "-"}</td>
              <td style="text-align:center;">${o.avgScore > 0 ? `${formatNum(o.percent)}%` : "-"}</td>
              <td style="text-align:center;">${escapeHtml(o.level.label)}</td>
            </tr>
          `
        )
        .join("");

      const actRows = d.activities
        .map(
          (a, idx) => `
            <tr>
              <td style="text-align:center;">${idx + 1}</td>
              <td>${escapeHtml(a.title)}<div style="font-size:11px; color:#64748b;">${escapeHtml(a.organizer)}</div></td>
              <td style="text-align:center;">${escapeHtml(formatThaiDate(a.event_date))}</td>
              <td style="text-align:center;">${formatInt(a.response_count)}</td>
              <td style="text-align:center; font-weight:700;">${a.avg_score > 0 ? formatNum(a.avg_score) : "-"}</td>
              <td style="text-align:center;">${a.avg_score > 0 ? `${formatNum(a.percent)}%` : "-"}</td>
              <td style="text-align:center;">${a.response_count === 0 ? "รอผู้ตอบ" : a.kpi_passed ? "ผ่าน" : "ไม่ผ่าน"}</td>
            </tr>
          `
        )
        .join("");

      const nowText = formatThaiDateTime(new Date().toISOString());

      const html = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>รายงานสรุปภาพรวม_${escapeHtml(d.periodLabel)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 12mm 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "Sarabun", sans-serif; color: #0f172a; font-size: 13px; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .hdr { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #7c3aed; padding-bottom: 10px; gap: 12px; }
    .kpi { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 12px 0 14px 0; }
    .kpi td { border: 1px solid #ddd6fe; background: #faf5ff; padding: 8px 6px; text-align: center; vertical-align: top; }
    .kpi-t { font-size: 11px; color: #475569; font-weight: 600; }
    .kpi-v { font-size: 16px; font-weight: 700; color: #5b21b6; margin-top: 2px; }
    .kpi-s { font-size: 10.5px; color: #64748b; margin-top: 2px; }
    .sec { font-size: 14px; font-weight: 700; color: #3b0764; margin: 14px 0 6px 0; padding-bottom: 3px; border-bottom: 1.5px solid #e9d5ff; page-break-after: avoid; }
    table.tbl { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 12px; margin-bottom: 12px; }
    table.tbl th, table.tbl td { border: 1px solid #cbd5e1; padding: 5px 6px; vertical-align: middle; word-wrap: break-word; }
    table.tbl th { background: #f3e8ff; color: #3b0764; font-weight: 700; text-align: center; }
    table.tbl tr { page-break-inside: avoid; }
    .ftr { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  <div class="hdr">
    <div style="display:flex; align-items:flex-start; gap:10px;">
      ${State.customLogoDataUrl ? `<img src="${State.customLogoDataUrl}" alt="โลโก้" style="width:50px; height:50px; object-fit:contain;" />` : ""}
      <div>
        <div style="font-size:12.5px; font-weight:600; color:#6d28d9;">${escapeHtml(CONFIG.ORG_NAME)}</div>
        <div style="font-size:18px; font-weight:700; color:#1e1b4b;">รายงานสรุปภาพรวมผลการประเมินความพึงพอใจกิจกรรมนักศึกษา</div>
        <div style="font-size:14px; font-weight:700; color:#5b21b6;">ประจำ${escapeHtml(d.periodLabel)}</div>
      </div>
    </div>
    <div style="text-align:right; font-size:11.5px; color:#475569; white-space:nowrap;">
      <div style="font-weight:700; color:#5b21b6;">CSPD Smart Eval</div>
      <div>${escapeHtml(d.periodLabel)}</div>
    </div>
  </div>

  <table class="kpi">
    <tr>
      <td>
        <div class="kpi-t">จำนวนกิจกรรมทั้งหมด</div>
        <div class="kpi-v">${formatInt(d.totalActivities)} โครงการ</div>
        <div class="kpi-s">มีผู้ตอบแล้ว ${formatInt(d.evaluatedCount)} โครงการ</div>
      </td>
      <td>
        <div class="kpi-t">ผู้ตอบแบบประเมินสะสม</div>
        <div class="kpi-v">${formatInt(d.totalResponses)} คน</div>
        <div class="kpi-s">เฉลี่ย ${formatNum(d.avgResponsesPerAct, 1)} คน/กิจกรรม</div>
      </td>
      <td>
        <div class="kpi-t">ความพึงพอใจเฉลี่ยรายปี</div>
        <div class="kpi-v">${d.annualMean > 0 ? `${formatNum(d.annualMean)}/5` : "-"}</div>
        <div class="kpi-s">${d.annualMean > 0 ? `ร้อยละ ${formatNum(d.annualPercent)}% (${d.annualLevel.label})` : "-"}</div>
      </td>
      <td>
        <div class="kpi-t">อัตราผ่านเกณฑ์ KPI</div>
        <div class="kpi-v">${d.evaluatedCount > 0 ? `${formatNum(d.kpiPassRate, 1)}%` : "-"}</div>
        <div class="kpi-s">${formatInt(d.kpiPassedCount)} / ${formatInt(d.evaluatedCount)} โครงการ (≥ ${CONFIG.DEFAULT_KPI_PASS_SCORE})</div>
      </td>
    </tr>
  </table>

  <div class="sec">1. สรุปผลการประเมินจำแนกตามหน่วยงาน / องค์กรผู้จัด (${formatInt(d.organizers.length)} หน่วยงาน)</div>
  <table class="tbl">
    <colgroup>
      <col style="width:7%;" />
      <col style="width:39%;" />
      <col style="width:10%;" />
      <col style="width:11%;" />
      <col style="width:10%;" />
      <col style="width:11%;" />
      <col style="width:12%;" />
    </colgroup>
    <thead>
      <tr>
        <th>ลำดับ</th>
        <th style="text-align:left;">หน่วยงาน / องค์กรผู้จัด</th>
        <th>กิจกรรม</th>
        <th>ผู้ตอบ (คน)</th>
        <th>เฉลี่ย (x̄)</th>
        <th>ร้อยละ (%)</th>
        <th>แปลความหมาย</th>
      </tr>
    </thead>
    <tbody>${orgRows}</tbody>
  </table>

  <div class="sec">2. รายการกิจกรรมทั้งหมด ประจำ${escapeHtml(d.periodLabel)} (${formatInt(d.activities.length)} โครงการ)</div>
  <table class="tbl">
    <colgroup>
      <col style="width:6%;" />
      <col style="width:40%;" />
      <col style="width:14%;" />
      <col style="width:10%;" />
      <col style="width:9%;" />
      <col style="width:11%;" />
      <col style="width:10%;" />
    </colgroup>
    <thead>
      <tr>
        <th>ที่</th>
        <th style="text-align:left;">ชื่อโครงการ / กิจกรรม</th>
        <th>วันที่จัด</th>
        <th>ผู้ตอบ</th>
        <th>เฉลี่ย</th>
        <th>ร้อยละ</th>
        <th>เกณฑ์ KPI</th>
      </tr>
    </thead>
    <tbody>${actRows}</tbody>
  </table>

  <div class="ftr">
    <span>ออกรายงานโดยระบบ CSPD Smart Eval (${escapeHtml(CONFIG.ORG_NAME)})</span>
    <span>ณ วันที่: ${escapeHtml(nowText)}</span>
  </div>
  <script>
    window.addEventListener("load", function () {
      var go = function () { setTimeout(function () { window.focus(); window.print(); }, 250); };
      if (document.fonts && document.fonts.ready) { document.fonts.ready.then(go); } else { go(); }
    });
  </script>
</body>
</html>`;

      printWin.document.open();
      printWin.document.write(html);
      printWin.document.close();
      Utils.logAudit("print_annual_a4", "annual", `${d.yearType}_${d.year}`, {});
    }
  };

  global.CSPD.AdminAnnual = AdminAnnual;
})(window);
