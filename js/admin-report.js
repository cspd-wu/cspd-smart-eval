/* ==========================================================================
   CSPD Smart Eval — Activity Evaluation Report, Chart.js, Feedback Moderation,
   A4 Browser Print (Sarabun, No Signature) & Dual-File Excel Export
   ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์
   ========================================================================== */

(function (global) {
  "use strict";

  const { CONFIG, sb, State, Utils } = global.CSPD;
  const {
    $,
    escapeHtml,
    formatNum,
    formatInt,
    formatThaiDate,
    formatThaiDateTime,
    deriveThaiYears,
    calcMean,
    calcSD,
    scoreToPercent,
    interpretScore,
    isMeaningfulFeedback
  } = Utils;

  let isInitialized = false;
  let criteriaChartInstance = null;
  let demoChartInstance = null;
  let activeDemoKey = "faculty";
  let feedbackDisplayLimits = {};
  let feedbackFilterModes = {}; // 'filtered' | 'pinned' | 'hidden'
  let printFeedbackModes = {}; // qId -> 'all' | 'pinned' | 'none'
  let questionsTableName = "activity_questions";
  let responsesTableName = "responses";
  let answersTableName = "response_answers";

  const PASTEL_BAR_COLORS = [
    "rgba(139, 92, 246, 0.82)",
    "rgba(236, 72, 153, 0.78)",
    "rgba(167, 139, 250, 0.85)",
    "rgba(244, 114, 182, 0.82)",
    "rgba(124, 58, 237, 0.78)",
    "rgba(192, 132, 252, 0.85)",
    "rgba(219, 39, 119, 0.75)",
    "rgba(99, 102, 241, 0.80)"
  ];

  const DEMO_DIMENSIONS = [
    { key: "faculty", label: "สำนักวิชา / วิทยาลัย" },
    { key: "year_level", label: "ชั้นปี" },
    { key: "gender", label: "เพศ" },
    { key: "role", label: "สถานะผู้เข้าร่วม" }
  ];

  // =========================================================================
  // Paginated Fetch & Flexible Field Helpers
  // =========================================================================
  async function fetchAllPaginated(buildQuery, pageSize = 1000) {
    const allRows = [];
    let from = 0;
    while (true) {
      const to = from + pageSize - 1;
      const { data, error } = await buildQuery().range(from, to);
      if (error) throw error;
      if (!Array.isArray(data) || data.length === 0) break;
      allRows.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return allRows;
  }

  function getActCode(act) {
    return (act && (act.code || act.activity_code)) || "-";
  }

  function getActOrganizer(act) {
    return (act && (act.organizer || act.organizer_unit || act.organization || act.department)) || "-";
  }

  function getActLocation(act) {
    return (act && (act.location || act.venue || act.place)) || "-";
  }

  function getActDate(act) {
    return (act && (act.event_date || act.activity_date || act.date)) || "";
  }

  function getActAcademicYear(act) {
    if (!act) return null;
    if (act.academic_year) return Number(act.academic_year);
    const d = getActDate(act);
    return d ? deriveThaiYears(d).academicYear : null;
  }

  function getActFiscalYear(act) {
    if (!act) return null;
    if (act.fiscal_year) return Number(act.fiscal_year);
    const d = getActDate(act);
    return d ? deriveThaiYears(d).fiscalYear : null;
  }

  function getActResponseCount(act) {
    if (!act) return 0;
    if (typeof act._responseCount === "number") return act._responseCount;
    if (Array.isArray(act.responses) && act.responses.length > 0 && typeof act.responses[0].count === "number") {
      return act.responses[0].count;
    }
    if (typeof act.response_count === "number") return act.response_count;
    return 0;
  }

  function isOpenQuestionType(rawVal) {
    const v = String(rawVal || "").toLowerCase();
    return /open|text|feedback|comment|suggest|essay|part_?3|sec_?3/.test(v);
  }

  function extractRatingScore(ans) {
    if (!ans || typeof ans !== "object") return null;
    const raw =
      ans.score ??
      ans.rating_value ??
      ans.rating ??
      ans.score_value ??
      ans.numeric_value ??
      ans.answer_rating;
    if (raw === null || raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
  }

  function extractOpenText(ans) {
    if (!ans || typeof ans !== "object") return "";
    const raw =
      ans.text_value ??
      ans.answer_text ??
      ans.text_answer ??
      ans.open_text ??
      ans.text ??
      ans.comment ??
      ans.value ??
      "";
    return String(raw || "").trim();
  }
function getResponseDemoValue(resp, key) {
    const demo =
      resp && typeof resp.demographics === "object" && resp.demographics !== null ? resp.demographics : {};
    if (key === "role") {
      return String(
        demo.role ??
          demo.participant_role ??
          demo.status ??
          demo.participant_status ??
          resp.role ??
          resp.status ??
          resp.participant_role ??
          resp.participant_status ??
          resp.respondent_status ??
          ""
      ).trim();
    }
    return String(demo[key] ?? resp[key] ?? "").trim();
  }

  // =========================================================================
  // AdminReport Module
  // =========================================================================
  const AdminReport = {
    init() {
      if (isInitialized) return;
      isInitialized = true;

      const yearSel = $("report-filter-year");
      if (yearSel) {
        yearSel.addEventListener("change", () => AdminReport.populateActivitySelector(true));
      }

      const actSel = $("report-select-activity");
      if (actSel) {
        actSel.addEventListener("change", () => {
          const val = actSel.value;
          if (val) AdminReport.loadReport(val);
        });
      }

      const refreshBtn = $("btn-refresh-report");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", async () => {
          await AdminReport.ensureActivitiesLoaded(true);
          AdminReport.populateYearFilter();
          AdminReport.populateActivitySelector(false);
          const val = actSel ? actSel.value : "";
          if (val) {
            await AdminReport.loadReport(val, true);
          } else {
            Utils.showToast("รีเฟรชรายการกิจกรรมเรียบร้อยแล้ว", "success");
          }
        });
      }

      // ปุ่มพิมพ์ A4 และ Dual Export
      const printOpenBtn = $("btn-open-print-a4");
      if (printOpenBtn) {
        printOpenBtn.addEventListener("click", () => AdminReport.openPrintModal());
      }

      const exportRawBtn = $("btn-export-raw");
      if (exportRawBtn) {
        exportRawBtn.addEventListener("click", () => AdminReport.exportRawExcel());
      }

      const exportPartBtn = $("btn-export-participants");
      if (exportPartBtn) {
        exportPartBtn.addEventListener("click", () => AdminReport.exportParticipantsExcel());
      }

      // Modal พิมพ์ A4 (เฉพาะปุ่มสั่งพิมพ์ / บันทึกเป็น PDF)
      const closePrintBtn = $("btn-close-print-a4");
      if (closePrintBtn) {
        closePrintBtn.addEventListener("click", () => AdminReport.closePrintModal());
      }

      const execPrintBtn = $("btn-exec-print-a4");
      if (execPrintBtn) {
        execPrintBtn.addEventListener("click", () => AdminReport.executePrintA4());
      }

      const demoCheck = $("print-include-demo");
      if (demoCheck) {
        demoCheck.addEventListener("change", () => AdminReport.updatePrintPreview());
      }

      const logoFile = $("print-logo-file");
      if (logoFile) {
        logoFile.addEventListener("change", (e) => AdminReport.handleLogoUpload(e));
      }

      const clearLogoBtn = $("btn-clear-print-logo");
      if (clearLogoBtn) {
        clearLogoBtn.addEventListener("click", () => AdminReport.clearCustomLogo());
      }
    },

    async ensureActivitiesLoaded(forceReload = false) {
      if (!forceReload && Array.isArray(State.adminActivities) && State.adminActivities.length > 0) {
        return State.adminActivities;
      }

      if (global.CSPD.AdminActivities && typeof global.CSPD.AdminActivities.loadAdminActivities === "function") {
        await global.CSPD.AdminActivities.loadAdminActivities(false);
        if (Array.isArray(State.adminActivities) && State.adminActivities.length > 0) {
          return State.adminActivities;
        }
      }

      if (!sb) return [];
      try {
        let rows = [];
        const withCount = await sb.from("activities").select("*, responses(count)");
        if (!withCount.error && Array.isArray(withCount.data)) {
          rows = withCount.data;
        } else {
          const plain = await sb.from("activities").select("*");
          if (plain.error) throw plain.error;
          rows = plain.data || [];
        }

        State.adminActivities = rows
          .map((r) => ({ ...r, _responseCount: getActResponseCount(r) }))
          .sort((a, b) => String(getActDate(b)).localeCompare(String(getActDate(a))));
        return State.adminActivities;
      } catch (err) {
        console.error("Report load activities fallback error:", err);
        Utils.showToast(`โหลดรายการกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
        return [];
      }
    },

    async openTab() {
      await AdminReport.ensureActivitiesLoaded(true);
      AdminReport.populateYearFilter();
      AdminReport.populateActivitySelector(false);

      const actSel = $("report-select-activity");
      if (State.currentReport && State.currentReport.activity) {
        if (actSel) actSel.value = State.currentReport.activity.id;
        await AdminReport.loadReport(State.currentReport.activity.id);
      } else if (actSel && actSel.value) {
        await AdminReport.loadReport(actSel.value);
      } else {
        AdminReport.showEmptyState("กรุณาเลือกกิจกรรมที่ต้องการดูรายงานสรุปผลด้านบน");
      }
    },

    async selectAndLoadActivity(activityId) {
      await AdminReport.ensureActivitiesLoaded(false);
      AdminReport.populateYearFilter();
      const yearSel = $("report-filter-year");
      if (yearSel) yearSel.value = "all";
      AdminReport.populateActivitySelector(false);

      const actSel = $("report-select-activity");
      if (actSel) actSel.value = activityId;
      await AdminReport.loadReport(activityId);
    },

    populateYearFilter() {
      const sel = $("report-filter-year");
      if (!sel) return;
      const prev = sel.value;
      const years = Array.from(
        new Set((State.adminActivities || []).map(getActAcademicYear).filter(Boolean))
      ).sort((a, b) => Number(b) - Number(a));

      sel.innerHTML =
        `<option value="all">ทุกปีการศึกษา</option>` +
        years.map((y) => `<option value="${escapeHtml(y)}">ปีการศึกษา ${escapeHtml(y)}</option>`).join("");

      if (prev && (prev === "all" || years.map(String).includes(String(prev)))) {
        sel.value = prev;
      }
    },

    populateActivitySelector(autoLoadFirst) {
      const yearVal = $("report-filter-year") ? $("report-filter-year").value : "all";
      const actSel = $("report-select-activity");
      if (!actSel) return;

      const prevId = actSel.value;
      const list = (State.adminActivities || []).filter((a) => {
        if (yearVal === "all") return true;
        return String(getActAcademicYear(a) || "") === String(yearVal);
      });

      if (!list.length) {
        actSel.innerHTML = `<option value="">-- ไม่มีกิจกรรมในปีการศึกษานี้ --</option>`;
        AdminReport.showEmptyState("ไม่พบกิจกรรมในปีการศึกษาที่เลือก");
        return;
      }

      actSel.innerHTML = list
        .map((a) => {
          const code = getActCode(a);
          const count = getActResponseCount(a);
          return `<option value="${escapeHtml(a.id)}">[${escapeHtml(code)}] ${escapeHtml(a.title)} (${formatInt(count)} คน)</option>`;
        })
        .join("");

      if (prevId && list.some((a) => String(a.id) === String(prevId))) {
        actSel.value = prevId;
      } else if (autoLoadFirst && list[0]) {
        actSel.value = list[0].id;
        AdminReport.loadReport(list[0].id);
      }
    },

    showEmptyState(msg) {
      const emptyEl = $("report-empty-state");
      const loadEl = $("report-loading-state");
      const contentEl = $("report-content");
      if (loadEl) loadEl.classList.add("hidden");
      if (contentEl) contentEl.classList.add("hidden");
      if (emptyEl) {
        emptyEl.classList.remove("hidden");
        const p = emptyEl.querySelector("p");
        if (p && msg) p.textContent = msg;
      }
    },

    // =======================================================================
    // โหลดข้อมูลรายงานกิจกรรมและคำนวณสถิติทั้งหมด
    // =======================================================================
    async loadReport(activityId, showToastOnDone = false) {
      if (!sb || !activityId) return;

      const emptyEl = $("report-empty-state");
      const loadEl = $("report-loading-state");
      const contentEl = $("report-content");
      if (emptyEl) emptyEl.classList.add("hidden");
      if (contentEl) contentEl.classList.add("hidden");
      if (loadEl) loadEl.classList.remove("hidden");

      try {
        // 1) ดึงข้อมูลกิจกรรม
        const { data: activity, error: actErr } = await sb
          .from("activities")
          .select("*")
          .eq("id", activityId)
          .single();
        if (actErr) throw actErr;

        // 2) ดึงชุดคำถามทั้งหมด (รองรับ activity_questions / questions และ section_type)
        let qRes = await sb.from(questionsTableName).select("*").eq("activity_id", activityId);
        if (qRes.error) {
          const altTable = questionsTableName === "activity_questions" ? "questions" : "activity_questions";
          const altQ = await sb.from(altTable).select("*").eq("activity_id", activityId);
          if (!altQ.error) {
            questionsTableName = altTable;
            qRes = altQ;
          }
        }
        if (qRes.error) throw qRes.error;

        const questions = (qRes.data || [])
          .map((q, idx) => {
            const rawType = q.section_type || q.question_type || q.type || "rating";
            const isOpenText = isOpenQuestionType(rawType);
            return {
              id: String(q.id),
              question_type: isOpenText ? "open_text" : "rating",
              category: String(q.category || q.category_name || q.section_name || q.group_name || "").trim(),
              question_text: String(q.question_text || q.text || q.label || q.title || "").trim(),
              is_overall: Boolean(q.is_overall || q.is_overall_question),
              is_active: q.is_active !== false && q.is_hidden !== true && q.is_deleted !== true,
              sort_order: Number(q.sort_order ?? q.order_index ?? q.display_order ?? idx + 1)
            };
          })
          .sort((a, b) => a.sort_order - b.sort_order);

        // 3) ดึง responses ทั้งหมดแบบแบ่งหน้า (รองรับ 3,000+ รายการ)
        const responses = await AdminReport.fetchResponsesForActivity(activityId);

        // 4) ดึง answers ทั้งหมดแบบแบ่งหน้า
        let answers = [];
        if (responses.length > 0) {
          const respIds = responses.map((r) => r.id);
          answers = await AdminReport.fetchAnswersForResponses(activityId, respIds);
        }

        // 5) ประมวลผลสถิติครบชุด
        const reportData = AdminReport.computeReportMetrics(activity, questions, responses, answers);
        State.currentReport = reportData;

        feedbackDisplayLimits = {};
        feedbackFilterModes = {};
        printFeedbackModes = {};
        reportData.openSections.forEach((sec) => {
          feedbackDisplayLimits[sec.question.id] = CONFIG.FEEDBACK_PAGE_SIZE;
          feedbackFilterModes[sec.question.id] = "filtered";
          printFeedbackModes[sec.question.id] = "all";
        });

        const firstAvailableDemo = DEMO_DIMENSIONS.find(
          (d) => reportData.demographics[d.key] && reportData.demographics[d.key].total > 0
        );
        activeDemoKey = firstAvailableDemo ? firstAvailableDemo.key : "faculty";

        if (loadEl) loadEl.classList.add("hidden");
        if (contentEl) contentEl.classList.remove("hidden");

        AdminReport.renderReportView();

        if (showToastOnDone) {
          Utils.showToast("อัปเดตข้อมูลรายงานล่าสุดเรียบร้อยแล้ว", "success");
        }
      } catch (err) {
        console.error("Load report error:", err);
        AdminReport.showEmptyState(`โหลดรายงานไม่สำเร็จ: ${err.message || err}`);
        Utils.showToast(`โหลดรายงานไม่สำเร็จ: ${err.message || err}`, "error");
      }
    },

    async fetchResponsesForActivity(activityId) {
      const candidates =
        responsesTableName === "responses"
          ? ["responses", "evaluation_responses"]
          : [responsesTableName, "responses"];

      let lastErr = null;
      for (const tbl of candidates) {
        try {
          const rows = await fetchAllPaginated(() =>
            sb.from(tbl).select("*").eq("activity_id", activityId).order("created_at", { ascending: true })
          );
          responsesTableName = tbl;
          return rows;
        } catch (_) {
          try {
            const rows2 = await fetchAllPaginated(() =>
              sb.from(tbl).select("*").eq("activity_id", activityId)
            );
            responsesTableName = tbl;
            return rows2;
          } catch (err2) {
            lastErr = err2;
          }
        }
      }
      throw lastErr || new Error("ไม่สามารถดึงข้อมูลผู้ตอบแบบประเมินได้");
    },

    async fetchAnswersForResponses(activityId, responseIds) {
      const candidateTables = Array.from(
        new Set([answersTableName, "response_answers", "evaluation_answers", "answers"])
      );

      for (const tbl of candidateTables) {
        const probeByResp = await sb.from(tbl).select("*").in("response_id", responseIds.slice(0, 1)).limit(1);
        if (!probeByResp.error) {
          answersTableName = tbl;
          const collected = [];
          const chunkSize = 150;
          for (let i = 0; i < responseIds.length; i += chunkSize) {
            const chunk = responseIds.slice(i, i + chunkSize);
            const rows = await fetchAllPaginated(() => sb.from(tbl).select("*").in("response_id", chunk));
            collected.push(...rows);
          }
          return collected;
        }

        const probeByAct = await sb.from(tbl).select("*").eq("activity_id", activityId).limit(1);
        if (!probeByAct.error) {
          answersTableName = tbl;
          return fetchAllPaginated(() => sb.from(tbl).select("*").eq("activity_id", activityId));
        }
      }

      throw new Error("ไม่พบตารางเก็บคำตอบแบบประเมินในฐานข้อมูล");
    },

    computeReportMetrics(activity, questions, responses, answers) {
      const totalRespondents = responses.length;
      const targetCount = Number(activity.target_participants ?? activity.target_count ?? 0);
      const responseRate = targetCount > 0 ? (totalRespondents / targetCount) * 100 : null;

      const answersByQuestion = new Map();
      const answersByResponse = new Map();
      answers.forEach((ans) => {
        const qid = String(ans.question_id || "").toLowerCase();
        if (!answersByQuestion.has(qid)) answersByQuestion.set(qid, []);
        answersByQuestion.get(qid).push(ans);

        const rid = String(ans.response_id || "").toLowerCase();
        if (!answersByResponse.has(rid)) answersByResponse.set(rid, new Map());
        answersByResponse.get(rid).set(qid, ans);
      });

      const responseTimeMap = new Map();
      responses.forEach((r) =>
        responseTimeMap.set(String(r.id || "").toLowerCase(), r.created_at || r.submitted_at || "")
      );

      // 1) คำนวณรายข้อสเกลคะแนน 1–5
      const ratingQuestions = questions.filter((q) => q.question_type === "rating");
      const allRatingScores = [];
      const criteriaStats = [];

      ratingQuestions.forEach((q) => {
        const qAnswers = answersByQuestion.get(String(q.id).toLowerCase()) || [];
        const scores = qAnswers.map(extractRatingScore).filter((s) => s !== null);
        if (!q.is_active && scores.length === 0) return;

        scores.forEach((s) => allRatingScores.push(s));
        const mean = calcMean(scores);
        const sd = calcSD(scores);
        const pct = scoreToPercent(mean);
        const level = interpretScore(mean);

        criteriaStats.push({
          index: criteriaStats.length + 1,
          question: q,
          count: scores.length,
          mean,
          sd,
          percent: pct,
          level,
          scores
        });
      });

      const totalMean = calcMean(allRatingScores);
      const totalSD = calcSD(allRatingScores);
      const totalPercent = scoreToPercent(totalMean);
      const totalLevel = interpretScore(totalMean);
      const isKpiPassed = totalRespondents > 0 && totalMean >= CONFIG.DEFAULT_KPI_PASS_SCORE;

      // 2) การ์ด "ความพึงพอใจโดยรวม" — แปลงค่าเฉลี่ยข้อภาพรวมเป็นร้อยละ ((x̄ ÷ 5) × 100)
      const overallItem =
        criteriaStats.find((c) => c.question.is_overall && c.count > 0) ||
        criteriaStats.find((c) => c.question.question_text.includes("ความพึงพอใจโดยรวม") && c.count > 0) ||
        null;

      const overallSatMean = overallItem ? overallItem.mean : totalMean;
      const overallSatPercent = scoreToPercent(overallSatMean);
      const overallSatSub = overallItem
        ? `ค่าเฉลี่ยข้อภาพรวม ${formatNum(overallSatMean)}/5`
        : totalRespondents > 0
        ? `แปลงจากค่าเฉลี่ยรวมทุกประเด็น (${formatNum(overallSatMean)}/5)`
        : "ยังไม่มีข้อมูลผู้ตอบ";

      // 3) สรุปข้อมูลทั่วไป (Demographics)
      const demographics = {};
      DEMO_DIMENSIONS.forEach((dim) => {
        const countMap = new Map();
        responses.forEach((r) => {
         const val = getResponseDemoValue(r, dim.key);
          if (!val) return;
          countMap.set(val, (countMap.get(val) || 0) + 1);
        });
        const total = Array.from(countMap.values()).reduce((a, b) => a + b, 0);
        const items = Array.from(countMap.entries())
          .map(([label, count]) => ({
            label,
            count,
            percent: total > 0 ? (count / total) * 100 : 0
          }))
          .sort((a, b) => b.count - a.count);
        demographics[dim.key] = { label: dim.label, total, items };
      });

      // 4) ข้อคำถามปลายเปิด (แยกอิสระแต่ละข้อ)
      const openQuestions = questions.filter((q) => q.question_type === "open_text");
      const openSections = openQuestions
        .map((q) => {
          const qAnswers = answersByQuestion.get(String(q.id).toLowerCase()) || [];
          const entries = qAnswers
            .map((ans) => {
              const text = extractOpenText(ans);
              return {
                id: ans.id,
                response_id: ans.response_id,
                text,
                meaningful: isMeaningfulFeedback(text),
                is_pinned: Boolean(ans.is_pinned),
                is_hidden: Boolean(ans.is_hidden),
                created_at: ans.created_at || responseTimeMap.get(String(ans.response_id || "").toLowerCase()) || ""
              };
            })
            .filter((e) => e.text.length > 0)
            .sort((a, b) => {
              if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
              return String(b.created_at).localeCompare(String(a.created_at));
            });

          return { question: q, entries };
        })
        .filter((sec) => sec.question.is_active || sec.entries.length > 0);

      return {
        activity,
        questions,
        responses,
        answersByResponse,
        totalRespondents,
        targetCount,
        responseRate,
        totalMean,
        totalSD,
        totalPercent,
        totalLevel,
        isKpiPassed,
        overallSatMean,
        overallSatPercent,
        overallSatSub,
        criteriaStats,
        demographics,
        openSections
      };
    },

    // =======================================================================
    // เรนเดอร์หน้าจอรายงานผลทั้งหมด
    // =======================================================================
    renderReportView() {
      const r = State.currentReport;
      if (!r) return;
      const act = r.activity;

      const titleEl = $("report-act-title");
      const metaEl = $("report-act-meta");
      const codeEl = $("report-act-code");
      const yearsEl = $("report-act-years");

      if (titleEl) titleEl.textContent = act.title;
      if (metaEl) {
        metaEl.textContent = `${getActOrganizer(act)} | วันที่จัด: ${formatThaiDate(getActDate(act))} | สถานที่: ${getActLocation(act)}`;
      }
      if (codeEl) codeEl.textContent = `รหัส: ${getActCode(act)}`;
      if (yearsEl) {
        yearsEl.textContent = `ปีการศึกษา ${getActAcademicYear(act) || "-"} | ปีงบประมาณ ${getActFiscalYear(act) || "-"}`;
      }

      // 5 การ์ด KPI
      $("kpi-resp-count").textContent = `${formatInt(r.totalRespondents)} คน`;
      $("kpi-resp-sub").textContent =
        r.targetCount > 0
          ? `อัตราตอบกลับ ${formatNum(r.responseRate, 1)}% (เป้า ${formatInt(r.targetCount)} คน)`
          : "ไม่ได้กำหนดจำนวนกลุ่มเป้าหมาย";

      $("kpi-mean-val").textContent = r.totalRespondents > 0 ? `${formatNum(r.totalMean)} / 5` : "-";
      $("kpi-sd-sub").textContent = `ส่วนเบี่ยงเบนมาตรฐาน (S.D.) = ${formatNum(r.totalSD)}`;

      $("kpi-percent-val").textContent = r.totalRespondents > 0 ? `${formatNum(r.totalPercent)}%` : "-";

      $("kpi-overall-val").textContent = r.totalRespondents > 0 ? `${formatNum(r.overallSatPercent)}%` : "-";
      $("kpi-overall-sub").textContent = r.overallSatSub;

      const levelBadge = $("kpi-level-badge");
      if (levelBadge) {
        levelBadge.textContent = r.totalLevel.label;
        levelBadge.className = `inline-flex items-center px-3.5 py-1 rounded-full text-sm font-bold border ${r.totalLevel.badgeClass}`;
      }

      const passBadge = $("kpi-pass-badge");
      if (passBadge) {
        if (r.totalRespondents === 0) {
          passBadge.textContent = "รอข้อมูลผู้ตอบ";
          passBadge.className = "text-xs font-medium text-slate-400 mt-1.5";
        } else if (r.isKpiPassed) {
          passBadge.textContent = `✓ ผ่านเกณฑ์ KPI (≥ ${CONFIG.DEFAULT_KPI_PASS_SCORE})`;
          passBadge.className = "text-xs font-semibold text-emerald-600 mt-1.5";
        } else {
          passBadge.textContent = `⚠ ต่ำกว่าเกณฑ์ KPI (< ${CONFIG.DEFAULT_KPI_PASS_SCORE})`;
          passBadge.className = "text-xs font-semibold text-rose-600 mt-1.5";
        }
      }

      AdminReport.renderCriteriaChart();
      AdminReport.renderDemoSwitcherAndChart();
      AdminReport.renderCriteriaTable();
      AdminReport.renderFeedbackSections();
    },

    renderCriteriaChart() {
      const r = State.currentReport;
      const canvas = $("report-chart-criteria");
      if (!canvas || !r || typeof global.Chart !== "function") return;

      if (criteriaChartInstance) {
        criteriaChartInstance.destroy();
        criteriaChartInstance = null;
      }

      const labels = r.criteriaStats.map((c) => `ข้อ ${c.index}`);
      const values = r.criteriaStats.map((c) => Number(c.mean.toFixed(2)));
      const bgColors = r.criteriaStats.map((_, i) => PASTEL_BAR_COLORS[i % PASTEL_BAR_COLORS.length]);

      criteriaChartInstance = new global.Chart(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "ค่าเฉลี่ย (เต็ม 5.00)",
              data: values,
              backgroundColor: bgColors,
              borderRadius: 10,
              maxBarThickness: 44
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                title(items) {
                  const idx = items[0] ? items[0].dataIndex : 0;
                  const stat = r.criteriaStats[idx];
                  return stat ? `ข้อ ${stat.index}: ${stat.question.question_text}` : "";
                },
                label(ctx) {
                  const stat = r.criteriaStats[ctx.dataIndex];
                  if (!stat) return "";
                  return `ค่าเฉลี่ย: ${formatNum(stat.mean)} | S.D.: ${formatNum(stat.sd)} | ร้อยละ ${formatNum(stat.percent)}% (${stat.level.label})`;
                }
              }
            }
          },
          scales: {
            y: {
              min: 0,
              max: 5,
              ticks: { stepSize: 1, font: { family: "Noto Sans Thai" } },
              grid: { color: "rgba(237, 233, 254, 0.8)" }
            },
            x: {
              ticks: { font: { family: "Noto Sans Thai", weight: "600" } },
              grid: { display: false }
            }
          }
        }
      });
    },

    renderDemoSwitcherAndChart() {
      const r = State.currentReport;
      const tabsEl = $("report-demo-tabs");
      const canvas = $("report-chart-demo");
      const emptyEl = $("report-demo-empty");
      if (!r || !tabsEl || !canvas) return;

      const available = DEMO_DIMENSIONS.filter((d) => r.demographics[d.key] && r.demographics[d.key].total > 0);

      if (!available.length) {
        tabsEl.innerHTML = "";
        if (demoChartInstance) {
          demoChartInstance.destroy();
          demoChartInstance = null;
        }
        canvas.classList.add("hidden");
        if (emptyEl) emptyEl.classList.remove("hidden");
        return;
      }

      if (!available.some((d) => d.key === activeDemoKey)) {
        activeDemoKey = available[0].key;
      }

      canvas.classList.remove("hidden");
      if (emptyEl) emptyEl.classList.add("hidden");

      tabsEl.innerHTML = available
        .map(
          (d) => `
            <button
              type="button"
              data-demo-key="${escapeHtml(d.key)}"
              class="px-3 py-1 rounded-full text-xs font-semibold transition-all ${
                d.key === activeDemoKey
                  ? "bg-brand-gradient text-white shadow-sm"
                  : "bg-violet-50 text-violet-700 hover:bg-violet-100"
              }"
            >
              ${escapeHtml(d.label)}
            </button>
          `
        )
        .join("");

      tabsEl.querySelectorAll("[data-demo-key]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeDemoKey = btn.getAttribute("data-demo-key");
          AdminReport.renderDemoSwitcherAndChart();
        });
      });

      if (typeof global.Chart !== "function") return;
      if (demoChartInstance) {
        demoChartInstance.destroy();
        demoChartInstance = null;
      }

      const dimData = r.demographics[activeDemoKey];
      const topItems = dimData.items.slice(0, 10);
      const isMany = topItems.length > 5;

      demoChartInstance = new global.Chart(canvas.getContext("2d"), {
        type: isMany ? "bar" : "doughnut",
        data: {
          labels: topItems.map((it) => it.label),
          datasets: [
            {
              label: "จำนวนผู้ตอบ (คน)",
              data: topItems.map((it) => it.count),
              backgroundColor: topItems.map((_, i) => PASTEL_BAR_COLORS[i % PASTEL_BAR_COLORS.length]),
              borderWidth: isMany ? 0 : 2,
              borderColor: "#ffffff",
              borderRadius: isMany ? 8 : 0
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: isMany ? "y" : "x",
          plugins: {
            legend: {
              display: !isMany,
              position: "bottom",
              labels: { font: { family: "Noto Sans Thai", size: 12 }, boxWidth: 12 }
            },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const item = topItems[ctx.dataIndex];
                  return item
                    ? ` ${item.label}: ${formatInt(item.count)} คน (${formatNum(item.percent)}%)`
                    : "";
                }
              }
            }
          },
          scales: isMany
            ? {
                x: { beginAtZero: true, ticks: { precision: 0, font: { family: "Noto Sans Thai" } } },
                y: { ticks: { font: { family: "Noto Sans Thai", size: 11 } }, grid: { display: false } }
              }
            : {}
        }
      });
    },

    renderCriteriaTable() {
      const r = State.currentReport;
      const tbody = $("report-criteria-tbody");
      if (!tbody || !r) return;

      if (!r.criteriaStats.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-400">ไม่มีข้อคำถามสเกลคะแนนในกิจกรรมนี้</td></tr>`;
        return;
      }

      const hasCategories = r.criteriaStats.some((c) => c.question.category);
      let rowsHtml = "";

      if (hasCategories) {
        const groups = [];
        const groupMap = new Map();
        r.criteriaStats.forEach((c) => {
          const cat = c.question.category || "ประเด็นทั่วไป";
          if (!groupMap.has(cat)) {
            const g = { category: cat, items: [] };
            groupMap.set(cat, g);
            groups.push(g);
          }
          groupMap.get(cat).items.push(c);
        });

        groups.forEach((g) => {
          rowsHtml += `
            <tr class="bg-violet-50/70">
              <td colspan="6" class="py-2.5 px-4 text-xs sm:text-sm font-bold text-violet-800">
                ✦ ${escapeHtml(g.category)}
              </td>
            </tr>
          `;
          const catScores = [];
          g.items.forEach((c) => {
            c.scores.forEach((s) => catScores.push(s));
            rowsHtml += AdminReport.buildCriteriaRowHtml(c);
          });
          const catMean = calcMean(catScores);
          const catSD = calcSD(catScores);
          const catPct = scoreToPercent(catMean);
          const catLevel = interpretScore(catMean);
          rowsHtml += `
            <tr class="bg-violet-50/40 font-semibold border-b border-violet-100">
              <td class="py-2.5 px-3 text-center text-xs text-violet-600">เฉลี่ย</td>
              <td class="py-2.5 px-4 text-xs sm:text-sm text-violet-900">เฉลี่ยหมวด: ${escapeHtml(g.category)}</td>
              <td class="py-2.5 px-3 text-center text-violet-800">${formatNum(catMean)}</td>
              <td class="py-2.5 px-3 text-center text-slate-600">${formatNum(catSD)}</td>
              <td class="py-2.5 px-3 text-center text-slate-700">${formatNum(catPct)}%</td>
              <td class="py-2.5 px-3 text-center">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold border ${catLevel.badgeClass}">
                  ${escapeHtml(catLevel.label)}
                </span>
              </td>
            </tr>
          `;
        });
      } else {
        r.criteriaStats.forEach((c) => {
          rowsHtml += AdminReport.buildCriteriaRowHtml(c);
        });
      }

      rowsHtml += `
        <tr class="bg-gradient-to-r from-violet-50 to-pink-50 font-bold border-t-2 border-violet-200">
          <td class="py-3.5 px-3"></td>
          <td class="py-3.5 px-4 text-sm text-violet-950">รวมเฉลี่ยภาพรวมทุกประเด็น</td>
          <td class="py-3.5 px-3 text-center text-violet-900">${formatNum(r.totalMean)}</td>
          <td class="py-3.5 px-3 text-center text-slate-700">${formatNum(r.totalSD)}</td>
          <td class="py-3.5 px-3 text-center text-slate-800">${formatNum(r.totalPercent)}%</td>
          <td class="py-3.5 px-3 text-center">
            <span class="px-3 py-1 rounded-full text-xs font-bold border ${r.totalLevel.badgeClass}">
              ${escapeHtml(r.totalLevel.label)}
            </span>
          </td>
        </tr>
      `;

      tbody.innerHTML = rowsHtml;
    },

    buildCriteriaRowHtml(c) {
      return `
        <tr class="border-b border-violet-50 hover:bg-violet-50/25">
          <td class="py-3 px-3 text-center font-semibold text-violet-700">${c.index}</td>
          <td class="py-3 px-4 text-sm text-slate-800">
            <span>${escapeHtml(c.question.question_text)}</span>
            ${
              c.question.is_overall
                ? `<span class="ml-2 inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-pink-50 text-pink-600 border border-pink-200">ข้อภาพรวม</span>`
                : ""
            }
          </td>
          <td class="py-3 px-3 text-center font-bold text-violet-800">${c.count > 0 ? formatNum(c.mean) : "-"}</td>
          <td class="py-3 px-3 text-center text-slate-600">${c.count > 0 ? formatNum(c.sd) : "-"}</td>
          <td class="py-3 px-3 text-center text-slate-700">${c.count > 0 ? `${formatNum(c.percent)}%` : "-"}</td>
          <td class="py-3 px-3 text-center">
            <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold border ${c.level.badgeClass}">
              ${escapeHtml(c.level.label)}
            </span>
          </td>
        </tr>
      `;
    },

    // =======================================================================
    // คัดกรองข้อความปลายเปิดแยกอิสระแต่ละข้อ (ปักหมุด / ซ่อน / โหลดทีละ 30)
    // =======================================================================
    renderFeedbackSections() {
      const r = State.currentReport;
      const container = $("report-feedback-sections");
      if (!container || !r) return;

      if (!r.openSections.length) {
        container.innerHTML = `
          <div class="clean-card p-6 text-center text-sm text-slate-400">
            กิจกรรมนี้ไม่มีข้อคำถามปลายเปิด / ข้อเสนอแนะ
          </div>
        `;
        return;
      }

      container.innerHTML = r.openSections
        .map((sec, sIdx) => {
          const qid = sec.question.id;
          const mode = feedbackFilterModes[qid] || "filtered";
          const limit = feedbackDisplayLimits[qid] || CONFIG.FEEDBACK_PAGE_SIZE;

          const meaningfulVisible = sec.entries.filter((e) => e.meaningful && !e.is_hidden);
          const pinnedItems = sec.entries.filter((e) => e.meaningful && !e.is_hidden && e.is_pinned);
          const hiddenOrNoise = sec.entries.filter((e) => e.is_hidden || !e.meaningful);

          let list = meaningfulVisible;
          if (mode === "pinned") list = pinnedItems;
          if (mode === "hidden") list = hiddenOrNoise;

          const visibleSlice = list.slice(0, limit);
          const hasMore = list.length > limit;

          return `
            <div class="clean-card p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-violet-100">
                <div>
                  <h4 class="text-base font-bold text-violet-950">
                    💬 ข้อปลายเปิดที่ ${sIdx + 1}: ${escapeHtml(sec.question.question_text)}
                  </h4>
                  <p class="text-xs text-slate-500 mt-0.5">
                    ผ่านการกรอง ${formatInt(meaningfulVisible.length)} รายการ • ปักหมุด ${formatInt(pinnedItems.length)} • ซ่อน/ข้อความว่าง ${formatInt(hiddenOrNoise.length)}
                  </p>
                </div>

                <div class="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    data-fb-mode="filtered"
                    data-fb-qid="${escapeHtml(qid)}"
                    class="px-3 py-1 rounded-full text-xs font-semibold ${
                      mode === "filtered"
                        ? "bg-brand-gradient text-white"
                        : "bg-violet-50 text-violet-700 hover:bg-violet-100"
                    }"
                  >แสดงทั้งหมด (${formatInt(meaningfulVisible.length)})</button>
                  <button
                    type="button"
                    data-fb-mode="pinned"
                    data-fb-qid="${escapeHtml(qid)}"
                    class="px-3 py-1 rounded-full text-xs font-semibold ${
                      mode === "pinned"
                        ? "bg-pink-600 text-white"
                        : "bg-pink-50 text-pink-700 hover:bg-pink-100"
                    }"
                  >📌 ปักหมุด (${formatInt(pinnedItems.length)})</button>
                  <button
                    type="button"
                    data-fb-mode="hidden"
                    data-fb-qid="${escapeHtml(qid)}"
                    class="px-3 py-1 rounded-full text-xs font-semibold ${
                      mode === "hidden"
                        ? "bg-slate-700 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }"
                  >ซ่อน / ข้อความว่าง (${formatInt(hiddenOrNoise.length)})</button>
                </div>
              </div>

              ${
                visibleSlice.length === 0
                  ? `<div class="py-6 text-center text-sm text-slate-400">ไม่มีข้อความในหมวดนี้</div>`
                  : `
                    <div class="space-y-2.5">
                      ${visibleSlice
                        .map(
                          (item) => `
                            <div class="p-3.5 rounded-2xl border ${
                              item.is_pinned
                                ? "bg-pink-50/50 border-pink-200"
                                : item.is_hidden
                                ? "bg-slate-50 border-slate-200 opacity-75"
                                : "bg-white border-violet-100"
                            } flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div class="flex-1 min-w-0">
                                <p class="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                                  ${item.is_pinned ? '<span class="mr-1 text-pink-600">📌</span>' : ""}“${escapeHtml(item.text)}”
                                </p>
                                <div class="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                  <span>${escapeHtml(formatThaiDateTime(item.created_at))}</span>
                                  ${!item.meaningful ? '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">กรองอัตโนมัติ (ข้อความว่าง)</span>' : ""}
                                  ${item.is_hidden ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">ถูกซ่อนโดยเจ้าหน้าที่</span>' : ""}
                                </div>
                              </div>

                              <div class="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  data-fb-pin="${escapeHtml(item.id)}"
                                  data-fb-qid="${escapeHtml(qid)}"
                                  class="px-2.5 py-1 rounded-xl text-xs font-medium border ${
                                    item.is_pinned
                                      ? "bg-pink-600 text-white border-pink-600"
                                      : "bg-white text-pink-600 border-pink-200 hover:bg-pink-50"
                                  }"
                                >${item.is_pinned ? "เลิกปักหมุด" : "📌 ปักหมุด"}</button>
                                <button
                                  type="button"
                                  data-fb-hide="${escapeHtml(item.id)}"
                                  data-fb-qid="${escapeHtml(qid)}"
                                  class="px-2.5 py-1 rounded-xl text-xs font-medium border ${
                                    item.is_hidden
                                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                                  }"
                                >${item.is_hidden ? "👁️ แสดงคืน" : "🙈 ซ่อน"}</button>
                              </div>
                            </div>
                          `
                        )
                        .join("")}
                    </div>
                  `
              }

              ${
                hasMore
                  ? `
                    <div class="text-center pt-2">
                      <button
                        type="button"
                        data-fb-more="${escapeHtml(qid)}"
                        class="btn-soft px-5 py-2 text-xs sm:text-sm"
                      >
                        โหลดเพิ่มเติม (แสดงแล้ว ${formatInt(visibleSlice.length)} จาก ${formatInt(list.length)} รายการ)
                      </button>
                    </div>
                  `
                  : ""
              }
            </div>
          `;
        })
        .join("");

      container.querySelectorAll("[data-fb-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const qid = btn.getAttribute("data-fb-qid");
          feedbackFilterModes[qid] = btn.getAttribute("data-fb-mode");
          AdminReport.renderFeedbackSections();
        });
      });

      container.querySelectorAll("[data-fb-more]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const qid = btn.getAttribute("data-fb-more");
          feedbackDisplayLimits[qid] = (feedbackDisplayLimits[qid] || CONFIG.FEEDBACK_PAGE_SIZE) + CONFIG.FEEDBACK_PAGE_SIZE;
          AdminReport.renderFeedbackSections();
        });
      });

      container.querySelectorAll("[data-fb-pin]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminReport.toggleFeedbackFlag(
            btn.getAttribute("data-fb-qid"),
            btn.getAttribute("data-fb-pin"),
            "is_pinned"
          );
        });
      });

      container.querySelectorAll("[data-fb-hide]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminReport.toggleFeedbackFlag(
            btn.getAttribute("data-fb-qid"),
            btn.getAttribute("data-fb-hide"),
            "is_hidden"
          );
        });
      });
    },

    async toggleFeedbackFlag(qid, answerId, fieldName) {
      const r = State.currentReport;
      if (!r || !sb) return;
      const sec = r.openSections.find((s) => String(s.question.id) === String(qid));
      if (!sec) return;
      const entry = sec.entries.find((e) => String(e.id) === String(answerId));
      if (!entry) return;

      const nextVal = !entry[fieldName];
      const patch = { [fieldName]: nextVal };
      if (fieldName === "is_pinned" && nextVal) patch.is_hidden = false;

      try {
        const { error } = await sb.from(answersTableName).update(patch).eq("id", entry.id);
        if (error) throw error;

        Object.assign(entry, patch);
        sec.entries.sort((a, b) => {
          if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
          return String(b.created_at).localeCompare(String(a.created_at));
        });

        AdminReport.renderFeedbackSections();
        Utils.showToast(
          fieldName === "is_pinned"
            ? nextVal
              ? "ปักหมุดความคิดเห็นแล้ว"
              : "ยกเลิกการปักหมุดแล้ว"
            : nextVal
            ? "ซ่อนความคิดเห็นจากรายงานแล้ว"
            : "นำความคิดเห็นกลับมาแสดงแล้ว",
          "success",
          2400
        );
      } catch (err) {
        Utils.showToast(`อัปเดตสถานะความคิดเห็นไม่สำเร็จ: ${err.message || err}`, "error");
      }
    },

    // =======================================================================
    // Modal พิมพ์รายงานขนาด A4 (ฟอนต์ Sarabun ไม่มีส่วนลงนาม — เฉพาะปุ่มสั่งพิมพ์)
    // =======================================================================
    openPrintModal() {
      const r = State.currentReport;
      if (!r) {
        Utils.showToast("กรุณาเลือกกิจกรรมก่อนสั่งพิมพ์รายงาน", "warning");
        return;
      }

      const modal = $("modal-print-a4");
      if (!modal) return;

      AdminReport.updateLogoStatusUi();
      AdminReport.renderPrintFeedbackControls();
      AdminReport.updatePrintPreview();
      modal.classList.remove("hidden");
    },

    closePrintModal() {
      const modal = $("modal-print-a4");
      if (modal) modal.classList.add("hidden");
    },

    handleLogoUpload(e) {
      const file = e.target && e.target.files ? e.target.files[0] : null;
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        Utils.showToast("กรุณาเลือกไฟล์รูปภาพโลโก้ (PNG/JPG)", "warning");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        State.customLogoDataUrl = String(reader.result || "");
        try {
          localStorage.setItem("cspd_report_logo", State.customLogoDataUrl);
        } catch (_) {
          // ignore quota limit
        }
        AdminReport.updateLogoStatusUi();
        AdminReport.updatePrintPreview();
        Utils.showToast("อัปโหลดโลโก้หน่วยงานเรียบร้อยแล้ว", "success");
      };
      reader.readAsDataURL(file);
    },

    clearCustomLogo() {
      State.customLogoDataUrl = "";
      localStorage.removeItem("cspd_report_logo");
      const fileInput = $("print-logo-file");
      if (fileInput) fileInput.value = "";
      AdminReport.updateLogoStatusUi();
      AdminReport.updatePrintPreview();
    },

    updateLogoStatusUi() {
      const statusEl = $("print-logo-status");
      const clearBtn = $("btn-clear-print-logo");
      const hasLogo = Boolean(State.customLogoDataUrl);
      if (statusEl) {
        statusEl.textContent = hasLogo ? "ใช้โลโก้ที่อัปโหลดแล้ว" : "ไม่ได้ใส่รูปโลโก้ (แสดงเฉพาะข้อความหัวกระดาษ)";
      }
      if (clearBtn) clearBtn.classList.toggle("hidden", !hasLogo);
    },

    renderPrintFeedbackControls() {
      const r = State.currentReport;
      const wrap = $("print-feedback-controls");
      if (!wrap || !r) return;

      if (!r.openSections.length) {
        wrap.innerHTML = `<p class="text-xs text-slate-400">ไม่มีข้อคำถามปลายเปิดในกิจกรรมนี้</p>`;
        return;
      }

      wrap.innerHTML = r.openSections
        .map((sec, idx) => {
          const qid = sec.question.id;
          const mode = printFeedbackModes[qid] || "all";
          const allCount = sec.entries.filter((e) => e.meaningful && !e.is_hidden).length;
          const pinCount = sec.entries.filter((e) => e.meaningful && !e.is_hidden && e.is_pinned).length;
          return `
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2 border-b border-violet-50 last:border-b-0">
              <div class="text-xs font-medium text-slate-700 line-clamp-1">
                ${idx + 1}. ${escapeHtml(sec.question.question_text)}
              </div>
              <select
                data-print-fb-qid="${escapeHtml(qid)}"
                class="cspd-input text-xs py-1.5 sm:w-64 shrink-0"
              >
                <option value="all" ${mode === "all" ? "selected" : ""}>แสดงทั้งหมด (${formatInt(allCount)})</option>
                <option value="pinned" ${mode === "pinned" ? "selected" : ""}>แสดงเฉพาะที่ปักหมุด (${formatInt(pinCount)})</option>
                <option value="none" ${mode === "none" ? "selected" : ""}>ไม่แสดงในรายงานนี้</option>
              </select>
            </div>
          `;
        })
        .join("");

      wrap.querySelectorAll("[data-print-fb-qid]").forEach((sel) => {
        sel.addEventListener("change", () => {
          const qid = sel.getAttribute("data-print-fb-qid");
          printFeedbackModes[qid] = sel.value;
          AdminReport.updatePrintPreview();
        });
      });
    },

    buildA4DocumentHtml() {
      const r = State.currentReport;
      if (!r) return "";
      const act = r.activity;
      const includeDemo = $("print-include-demo") ? $("print-include-demo").checked : true;
      const nowText = formatThaiDateTime(new Date().toISOString());

      let sectionNo = 1;

      // 1) ตารางสรุปข้อมูลทั่วไป
      let demoSectionHtml = "";
      const activeDemos = DEMO_DIMENSIONS.filter((d) => r.demographics[d.key] && r.demographics[d.key].total > 0);
      if (includeDemo && activeDemos.length > 0) {
        const subTables = activeDemos
          .map((d) => {
            const dim = r.demographics[d.key];
            const rows = dim.items
              .map(
                (it, idx) => `
                  <tr>
                    <td style="text-align:center;">${idx + 1}</td>
                    <td>${escapeHtml(it.label)}</td>
                    <td style="text-align:center;">${formatInt(it.count)}</td>
                    <td style="text-align:center;">${formatNum(it.percent)}%</td>
                  </tr>
                `
              )
              .join("");

            return `
              <div style="margin-bottom:10px; page-break-inside:avoid;">
                <div style="font-size:13px; font-weight:700; color:#334155; margin-bottom:4px;">
                  จำแนกตาม${escapeHtml(dim.label)} (n = ${formatInt(dim.total)} คน)
                </div>
                <table class="a4-table">
                  <colgroup>
                    <col style="width:10%;" />
                    <col style="width:56%;" />
                    <col style="width:17%;" />
                    <col style="width:17%;" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>ลำดับ</th>
                      <th style="text-align:left;">รายการ</th>
                      <th>จำนวน (คน)</th>
                      <th>ร้อยละ (%)</th>
                    </tr>
                  </thead>
                  <tbody>${rows}</tbody>
                </table>
              </div>
            `;
          })
          .join("");

        demoSectionHtml = `
          <div class="a4-section-title">${sectionNo++}. สรุปข้อมูลทั่วไปของผู้ตอบแบบประเมิน</div>
          ${subTables}
        `;
      }

      // 2) ตารางสรุปผลการประเมินความพึงพอใจรายประเด็น
      const hasCategories = r.criteriaStats.some((c) => c.question.category);
      let criteriaRows = "";
      if (hasCategories) {
        const groups = [];
        const map = new Map();
        r.criteriaStats.forEach((c) => {
          const cat = c.question.category || "ประเด็นทั่วไป";
          if (!map.has(cat)) {
            const g = { category: cat, items: [] };
            map.set(cat, g);
            groups.push(g);
          }
          map.get(cat).items.push(c);
        });

        groups.forEach((g) => {
          criteriaRows += `
            <tr class="a4-row-cat">
              <td colspan="6">${escapeHtml(g.category)}</td>
            </tr>
          `;
          const catScores = [];
          g.items.forEach((c) => {
            c.scores.forEach((s) => catScores.push(s));
            criteriaRows += `
              <tr>
                <td style="text-align:center;">${c.index}</td>
                <td>${escapeHtml(c.question.question_text)}</td>
                <td style="text-align:center; font-weight:700;">${c.count > 0 ? formatNum(c.mean) : "-"}</td>
                <td style="text-align:center;">${c.count > 0 ? formatNum(c.sd) : "-"}</td>
                <td style="text-align:center;">${c.count > 0 ? `${formatNum(c.percent)}%` : "-"}</td>
                <td style="text-align:center;">${escapeHtml(c.level.label)}</td>
              </tr>
            `;
          });
          const cm = calcMean(catScores);
          const cs = calcSD(catScores);
          criteriaRows += `
            <tr class="a4-row-cat">
              <td style="text-align:center;">-</td>
              <td>เฉลี่ยหมวด: ${escapeHtml(g.category)}</td>
              <td style="text-align:center;">${formatNum(cm)}</td>
              <td style="text-align:center;">${formatNum(cs)}</td>
              <td style="text-align:center;">${formatNum(scoreToPercent(cm))}%</td>
              <td style="text-align:center;">${escapeHtml(interpretScore(cm).label)}</td>
            </tr>
          `;
        });
      } else {
        criteriaRows = r.criteriaStats
          .map(
            (c) => `
              <tr>
                <td style="text-align:center;">${c.index}</td>
                <td>${escapeHtml(c.question.question_text)}</td>
                <td style="text-align:center; font-weight:700;">${c.count > 0 ? formatNum(c.mean) : "-"}</td>
                <td style="text-align:center;">${c.count > 0 ? formatNum(c.sd) : "-"}</td>
                <td style="text-align:center;">${c.count > 0 ? `${formatNum(c.percent)}%` : "-"}</td>
                <td style="text-align:center;">${escapeHtml(c.level.label)}</td>
              </tr>
            `
          )
          .join("");
      }

      criteriaRows += `
        <tr class="a4-row-total">
          <td></td>
          <td>รวมเฉลี่ยภาพรวมทุกประเด็น</td>
          <td style="text-align:center;">${formatNum(r.totalMean)}</td>
          <td style="text-align:center;">${formatNum(r.totalSD)}</td>
          <td style="text-align:center;">${formatNum(r.totalPercent)}%</td>
          <td style="text-align:center;">${escapeHtml(r.totalLevel.label)}</td>
        </tr>
      `;

      const criteriaSectionHtml = `
        <div class="a4-section-title">${sectionNo++}. สรุปผลการประเมินความพึงพอใจรายประเด็น</div>
        <table class="a4-table">
          <colgroup>
            <col style="width:7%;" />
            <col style="width:45%;" />
            <col style="width:12%;" />
            <col style="width:10%;" />
            <col style="width:13%;" />
            <col style="width:13%;" />
          </colgroup>
          <thead>
            <tr>
              <th>ข้อ</th>
              <th style="text-align:left;">ประเด็นการประเมิน</th>
              <th>ค่าเฉลี่ย (x̄)</th>
              <th>S.D.</th>
              <th>ร้อยละ (%)</th>
              <th>แปลความหมาย</th>
            </tr>
          </thead>
          <tbody>${criteriaRows}</tbody>
        </table>
        <div style="font-size:11.5px; color:#475569; margin-top:-6px; margin-bottom:12px;">
          เกณฑ์แปลความหมาย: 4.51–5.00 = มากที่สุด | 3.51–4.50 = มาก | 2.51–3.50 = ปานกลาง | 1.51–2.50 = น้อย | 1.00–1.50 = น้อยที่สุด
        </div>
      `;

      // 3) ส่วนข้อคำถามปลายเปิด (ตัดข้อความ "(คัดกรองข้อความว่างแล้ว)" ออก)
      let openSectionsHtml = "";
      r.openSections.forEach((sec) => {
        const mode = printFeedbackModes[sec.question.id] || "all";
        if (mode === "none") return;

        const items =
          mode === "pinned"
            ? sec.entries.filter((e) => e.meaningful && !e.is_hidden && e.is_pinned)
            : sec.entries.filter((e) => e.meaningful && !e.is_hidden);

        const modeSuffix = mode === "pinned" ? " (เฉพาะข้อความที่ปักหมุด)" : "";
        const bodyHtml =
          items.length === 0
            ? `<div style="font-size:13px; color:#64748b; margin:4px 0 12px 12px;">- ไม่มีข้อความในหมวดนี้ -</div>`
            : `<ul class="a4-feedback-list">${items
                .map((it) => `<li>“${escapeHtml(it.text)}”</li>`)
                .join("")}</ul>`;

        openSectionsHtml += `
          <div class="a4-section-title">
            ${sectionNo++}. ${escapeHtml(sec.question.question_text)}${modeSuffix} – ${formatInt(items.length)} รายการ
          </div>
          ${bodyHtml}
        `;
      });

      const rateSubText =
        r.targetCount > 0 ? `(${formatNum(r.responseRate, 1)}% ของเป้า ${formatInt(r.targetCount)})` : "";

      return `
        <div class="a4-sheet">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px; border-bottom:2px solid #7c3aed; padding-bottom:10px;">
            <div style="display:flex; align-items:flex-start; gap:12px; flex:1;">
              ${
                State.customLogoDataUrl
                  ? `<img src="${State.customLogoDataUrl}" alt="โลโก้หน่วยงาน" style="width:54px; height:54px; object-fit:contain; flex-shrink:0;" />`
                  : ""
              }
              <div>
                <div style="font-size:12.5px; font-weight:600; color:#6d28d9;">${escapeHtml(CONFIG.ORG_NAME)}</div>
                <div style="font-size:18px; font-weight:700; color:#1e1b4b; line-height:1.3;">
                  รายงานสรุปผลการประเมินความพึงพอใจโครงการ / กิจกรรม
                </div>
                <div style="font-size:15.5px; font-weight:700; color:#3b0764; margin-top:2px;">
                  ${escapeHtml(act.title)}
                </div>
                <div style="font-size:12.5px; color:#475569; margin-top:3px;">
                  หน่วยงาน / องค์กรผู้จัด: ${escapeHtml(getActOrganizer(act))}<br/>
                  วันที่จัดกิจกรรม: ${escapeHtml(formatThaiDate(getActDate(act)))} | สถานที่จัด: ${escapeHtml(getActLocation(act))}
                </div>
              </div>
            </div>
            <div style="text-align:right; font-size:12px; color:#475569; white-space:nowrap; flex-shrink:0;">
              <div style="font-weight:700; color:#5b21b6;">รหัส: ${escapeHtml(getActCode(act))}</div>
              <div>ปีการศึกษา ${escapeHtml(getActAcademicYear(act) || "-")}</div>
              <div>ปีงบประมาณ ${escapeHtml(getActFiscalYear(act) || "-")}</div>
            </div>
          </div>

          <table class="a4-kpi-table">
            <colgroup>
              <col style="width:17%;" />
              <col style="width:15%;" />
              <col style="width:13%;" />
              <col style="width:16%;" />
              <col style="width:22%;" />
              <col style="width:17%;" />
            </colgroup>
            <tr>
              <td>
                <div class="a4-kpi-title">ผู้ตอบแบบประเมิน</div>
                <div class="a4-kpi-value">${formatInt(r.totalRespondents)} คน</div>
                ${rateSubText ? `<div class="a4-kpi-sub">${escapeHtml(rateSubText)}</div>` : ""}
              </td>
              <td>
                <div class="a4-kpi-title">ค่าเฉลี่ยรวม (x̄)</div>
                <div class="a4-kpi-value">${formatNum(r.totalMean)}/5</div>
              </td>
              <td>
                <div class="a4-kpi-title">S.D. รวม</div>
                <div class="a4-kpi-value">${formatNum(r.totalSD)}</div>
              </td>
              <td>
                <div class="a4-kpi-title">คิดเป็นร้อยละ</div>
                <div class="a4-kpi-value">${formatNum(r.totalPercent)}%</div>
              </td>
              <td>
                <div class="a4-kpi-title">ความพึงพอใจโดยรวม</div>
                <div class="a4-kpi-value">${formatNum(r.overallSatPercent)}%</div>
                <div class="a4-kpi-sub">(${escapeHtml(r.overallSatSub)})</div>
              </td>
              <td>
                <div class="a4-kpi-title">ระดับความพึงพอใจ</div>
                <div class="a4-kpi-value">${escapeHtml(r.totalLevel.label)}</div>
              </td>
            </tr>
          </table>

          ${demoSectionHtml}
          ${criteriaSectionHtml}
          ${openSectionsHtml}

          <div class="a4-footer">
            <span>ออกรายงานโดยระบบ CSPD Smart Eval (${escapeHtml(CONFIG.ORG_NAME)})</span>
            <span>ณ วันที่: ${escapeHtml(nowText)}</span>
          </div>
        </div>
      `;
    },

    updatePrintPreview() {
      const previewEl = $("print-a4-preview");
      if (!previewEl) return;
      previewEl.innerHTML = AdminReport.buildA4DocumentHtml();
    },

    executePrintA4() {
      const r = State.currentReport;
      if (!r) return;
      const docBodyHtml = AdminReport.buildA4DocumentHtml();
      const docTitle = `รายงานผลการประเมิน_${getActCode(r.activity)}`;

      const printWin = window.open("", "_blank", "width=900,height=1000");
      if (!printWin) {
        Utils.showToast("เบราว์เซอร์บล็อกหน้าต่างป๊อปอัป กรุณาอนุญาตป๊อปอัปสำหรับเว็บนี้แล้วกดสั่งพิมพ์อีกครั้ง", "warning", 5500);
        return;
      }

      const fullHtml = `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    @page { size: A4 portrait; margin: 12mm 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: "Sarabun", sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .a4-sheet { width: 100%; font-size: 13.5px; line-height: 1.48; }
    .a4-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 6px 0 12px 0; font-size: 12.5px; }
    .a4-table th, .a4-table td { border: 1px solid #cbd5e1; padding: 5px 7px; vertical-align: middle; word-wrap: break-word; overflow-wrap: break-word; }
    .a4-table th { background: #f3e8ff; color: #3b0764; font-weight: 700; text-align: center; }
    .a4-table tr { page-break-inside: avoid; }
    .a4-table tr.a4-row-cat td { background: #faf5ff; font-weight: 700; color: #4c1d95; }
    .a4-table tr.a4-row-total td { background: #fdf2f8; font-weight: 700; color: #3b0764; }
    .a4-kpi-table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 10px 0 14px 0; }
    .a4-kpi-table td { border: 1px solid #ddd6fe; background: #faf5ff; padding: 7px 5px; text-align: center; vertical-align: top; }
    .a4-kpi-title { font-size: 11px; color: #475569; font-weight: 600; }
    .a4-kpi-value { font-size: 15.5px; font-weight: 700; color: #5b21b6; margin-top: 2px; }
    .a4-kpi-sub { font-size: 10px; color: #64748b; margin-top: 2px; }
    .a4-section-title { font-size: 14px; font-weight: 700; color: #3b0764; margin: 12px 0 5px 0; padding-bottom: 3px; border-bottom: 1.5px solid #e9d5ff; page-break-after: avoid; }
    .a4-feedback-list { margin: 5px 0 10px 0; padding-left: 18px; }
    .a4-feedback-list li { margin-bottom: 3px; page-break-inside: avoid; }
    .a4-footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 11px; color: #64748b; }
  </style>
</head>
<body>
  ${docBodyHtml}
  <script>
    window.addEventListener("load", function () {
      var runPrint = function () { setTimeout(function () { window.focus(); window.print(); }, 250); };
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(runPrint);
      } else {
        runPrint();
      }
    });
  </script>
</body>
</html>`;

      printWin.document.open();
      printWin.document.write(fullHtml);
      printWin.document.close();

      Utils.logAudit("print_report_a4", "activity", r.activity.id, { code: getActCode(r.activity) });
    },

    // =======================================================================
    // Dual Export ไฟล์ที่ 1: ผลประเมินดิบ (.xlsx 2 ชีต — ตัดรหัสนักศึกษา 100%)
    // =======================================================================
    exportRawExcel() {
      const r = State.currentReport;
      if (!r) return;
      if (typeof global.XLSX === "undefined") {
        Utils.showToast("ไม่พบไลบรารี SheetJS สำหรับส่งออกไฟล์ Excel", "error");
        return;
      }

      const act = r.activity;
      const wb = global.XLSX.utils.book_new();

      const summaryRows = [
        [CONFIG.ORG_NAME],
        ["รายงานสรุปผลการประเมินความพึงพอใจกิจกรรม"],
        [],
        ["ชื่อกิจกรรม", act.title],
        ["รหัสกิจกรรม", getActCode(act)],
        ["หน่วยงานผู้จัด", getActOrganizer(act)],
        ["วันที่จัดกิจกรรม", formatThaiDate(getActDate(act))],
        ["สถานที่จัด", getActLocation(act)],
        ["ปีการศึกษา / ปีงบประมาณ", `${getActAcademicYear(act) || "-"} / ${getActFiscalYear(act) || "-"}`],
        ["จำนวนผู้ตอบ (คน)", r.totalRespondents],
        ["ค่าเฉลี่ยรวม (x̄)", Number(formatNum(r.totalMean))],
        ["ส่วนเบี่ยงเบนมาตรฐานรวม (S.D.)", Number(formatNum(r.totalSD))],
        ["คิดเป็นร้อยละ (%)", Number(formatNum(r.totalPercent))],
        ["ความพึงพอใจโดยรวม (%)", Number(formatNum(r.overallSatPercent))],
        ["ระดับความพึงพอใจ", r.totalLevel.label],
        [],
        ["ข้อที่", "หมวดหมู่", "ประเด็นการประเมิน", "ค่าเฉลี่ย (x̄)", "S.D.", "ร้อยละ (%)", "แปลความหมาย"]
      ];

      r.criteriaStats.forEach((c) => {
        summaryRows.push([
          c.index,
          c.question.category || "-",
          c.question.question_text,
          Number(formatNum(c.mean)),
          Number(formatNum(c.sd)),
          Number(formatNum(c.percent)),
          c.level.label
        ]);
      });

      summaryRows.push([
        "",
        "",
        "รวมเฉลี่ยภาพรวมทุกประเด็น",
        Number(formatNum(r.totalMean)),
        Number(formatNum(r.totalSD)),
        Number(formatNum(r.totalPercent)),
        r.totalLevel.label
      ]);

      const wsSummary = global.XLSX.utils.aoa_to_sheet(summaryRows);
      global.XLSX.utils.book_append_sheet(wb, wsSummary, "สรุปสถิติ");

      const orderedQuestions = [
        ...r.criteriaStats.map((c) => c.question),
        ...r.openSections.map((s) => s.question)
      ];

      const rawHeader = [
        "ลำดับ",
        "วัน-เวลาที่ส่ง",
        "สำนักวิชา/วิทยาลัย",
        "ชั้นปี",
        "เพศ",
        "สถานะ",
        ...orderedQuestions.map((q, idx) => `${idx + 1}. ${q.question_text}`)
      ];

      const rawRows = [rawHeader];
      r.responses.forEach((resp, idx) => {
        const ansMap = r.answersByResponse.get(String(resp.id || "").toLowerCase()) || new Map();
        const row = [
          idx + 1,
          formatThaiDateTime(resp.created_at || resp.submitted_at),
          getResponseDemoValue(resp, "faculty") || "-",
          getResponseDemoValue(resp, "year_level") || "-",
          getResponseDemoValue(resp, "gender") || "-",
          getResponseDemoValue(resp, "role") || "-"
        ];

        orderedQuestions.forEach((q) => {
          const ans = ansMap.get(String(q.id || "").toLowerCase());
          if (!ans) {
            row.push("");
          } else if (q.question_type === "rating") {
            const sc = extractRatingScore(ans);
            row.push(sc !== null ? sc : "");
          } else {
            row.push(extractOpenText(ans));
          }
        });

        rawRows.push(row);
      });

      const wsRaw = global.XLSX.utils.aoa_to_sheet(rawRows);
      global.XLSX.utils.book_append_sheet(wb, wsRaw, "ผลประเมินดิบ");

      const fileName = `CSPD_RawData_${getActCode(act)}.xlsx`;
      global.XLSX.writeFile(wb, fileName);
      Utils.logAudit("export_raw_excel", "activity", act.id, { file: fileName, count: r.totalRespondents });
      Utils.showToast(`ส่งออกไฟล์ผลประเมินดิบ (${fileName}) เรียบร้อยแล้ว`, "success");
    },

    // =======================================================================
    // Dual Export ไฟล์ที่ 2: รายชื่อผู้ตอบ (.xlsx แยกต่างหาก — เฉพาะรหัสนักศึกษา+เวลา)
    // =======================================================================
    async exportParticipantsExcel() {
      const r = State.currentReport;
      if (!r || !sb) return;
      if (typeof global.XLSX === "undefined") {
        Utils.showToast("ไม่พบไลบรารี SheetJS สำหรับส่งออกไฟล์ Excel", "error");
        return;
      }

      const act = r.activity;

      try {
        Utils.setLoading(true, "กำลังเตรียมไฟล์รายชื่อผู้ตอบแบบประเมิน...");

        let rows = null;
        const candidateTables = ["participant_logs", "evaluation_participants", "participants"];
        for (const tbl of candidateTables) {
          try {
            const fetched = await fetchAllPaginated(() =>
              sb
                .from(tbl)
                .select("student_id, submitted_at, created_at")
                .eq("activity_id", act.id)
                .order("submitted_at", { ascending: true })
            );
            rows = fetched;
            break;
          } catch (_) {
            try {
              const fetched2 = await fetchAllPaginated(() =>
                sb
                  .from(tbl)
                  .select("student_id, created_at")
                  .eq("activity_id", act.id)
                  .order("created_at", { ascending: true })
              );
              rows = fetched2;
              break;
            } catch (__) {
              // try next table
            }
          }
        }

        if (!rows || rows.length === 0) {
          Utils.showToast("กิจกรรมนี้ไม่มีข้อมูลรหัสนักศึกษาที่บันทึกไว้ (หรือปิดช่องรหัสนักศึกษาไว้)", "info", 4500);
          return;
        }

        const aoa = [
          [CONFIG.ORG_NAME],
          [`รายชื่อผู้ส่งแบบประเมินกิจกรรม: ${act.title} (${getActCode(act)})`],
          ["หมายเหตุ: ไฟล์นี้แยกออกจากผลคะแนนและข้อเสนอแนะ 100% เพื่อคุ้มครองความเป็นส่วนตัวของผู้ตอบ"],
          [],
          ["ลำดับ", "รหัสนักศึกษา", "วัน-เวลาที่ส่งแบบประเมิน"]
        ];

        rows.forEach((p, idx) => {
          aoa.push([
            idx + 1,
            String(p.student_id || "-"),
            formatThaiDateTime(p.submitted_at || p.created_at)
          ]);
        });

        const wb = global.XLSX.utils.book_new();
        const ws = global.XLSX.utils.aoa_to_sheet(aoa);
        global.XLSX.utils.book_append_sheet(wb, ws, "รายชื่อผู้ตอบ");

        const fileName = `CSPD_Participants_${getActCode(act)}.xlsx`;
        global.XLSX.writeFile(wb, fileName);
        await Utils.logAudit("export_participants_excel", "activity", act.id, {
          file: fileName,
          count: rows.length
        });
        Utils.showToast(`ส่งออกรายชื่อผู้ตอบ ${formatInt(rows.length)} รายการเรียบร้อยแล้ว`, "success");
      } catch (err) {
        console.error("Export participants error:", err);
        Utils.showToast(`ส่งออกรายชื่อผู้ตอบไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    }
  };

  global.CSPD.AdminReport = AdminReport;
})(window);
