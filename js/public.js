/* ==========================================================================
   CSPD Smart Eval — Public Home, Schedule Window Check,
   3-Section Dynamic Evaluation, Auto-RPC Discovery & Digital Slip
   ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์
   ========================================================================== */

(function (global) {
  "use strict";

  const {
    CONFIG,
    FACULTIES,
    YEAR_LEVELS,
    GENDERS,
    PARTICIPANT_ROLES,
    RATING_LABELS,
    DEFAULT_QUESTIONS,
    sb,
    State,
    Utils
  } = global.CSPD;

  const { $, escapeHtml, formatThaiDate, formatThaiDateTime, getDefaultPosterSvg } = Utils;

  // =========================================================================
  // ข้อมูลตัวอย่าง (Demo Preview) ครบทั้ง 3 รูปแบบฟอร์ม
  // =========================================================================
  const DEMO_ACTIVITIES = [
    {
      id: "demo-1",
      code: "DEMO-01",
      title: "โครงการปฐมนิเทศและเสริมสร้างทักษะผู้นำนักศึกษา ประจำปีการศึกษา 2569",
      organizer: "ฝ่ายพัฒนากิจกรรมสร้างสรรค์ ศูนย์ส่งเสริมและพัฒนานักศึกษา",
      event_date: "2026-12-18",
      location: "หอประชุมใหญ่ อาคารไทยบุรี",
      academic_year: 2569,
      fiscal_year: 2570,
      target_count: 500,
      is_open: true,
      poster_url: "",
      collect_student_id: true,
      collect_faculty: true,
      collect_year_level: false,
      collect_gender: false,
      collect_role: false,
      questions: DEFAULT_QUESTIONS.map((q, idx) => ({
        ...q,
        id: `demo-1-q-${idx + 1}`,
        sort_order: idx + 1,
        is_active: true
      }))
    },
    {
      id: "demo-2",
      code: "DEMO-02",
      title: "มหกรรมการแข่งขันกีฬาและสานสัมพันธ์นักศึกษา (แบบแบ่งหมวดหมู่ + ครบ 5 ช่อง)",
      organizer: "องค์การบริหาร องค์การนักศึกษา มหาวิทยาลัยวลัยลักษณ์",
      event_date: "2026-12-22",
      location: "สนามกีฬากลาง มหาวิทยาลัยวลัยลักษณ์",
      academic_year: 2569,
      fiscal_year: 2570,
      target_count: 1500,
      is_open: true,
      poster_url: "",
      collect_student_id: true,
      collect_faculty: true,
      collect_year_level: true,
      collect_gender: true,
      collect_role: true,
      questions: [
        {
          id: "demo-2-q-1",
          question_type: "rating",
          category: "ด้านการบริหารจัดการและสถานที่",
          question_text: "ความเหมาะสมของวัน เวลา และกำหนดการจัดกิจกรรม",
          is_overall: false,
          is_required: true,
          sort_order: 1,
          is_active: true
        },
        {
          id: "demo-2-q-2",
          question_type: "rating",
          category: "ด้านการบริหารจัดการและสถานที่",
          question_text: "ความพร้อมของสถานที่ อุปกรณ์ และระบบอำนวยความสะดวก",
          is_overall: false,
          is_required: true,
          sort_order: 2,
          is_active: true
        },
        {
          id: "demo-2-q-3",
          question_type: "rating",
          category: "ด้านประโยชน์และความพึงพอใจโดยรวม",
          question_text: "กิจกรรมช่วยส่งเสริมความสามัคคีและทักษะการทำงานร่วมกัน",
          is_overall: false,
          is_required: true,
          sort_order: 3,
          is_active: true
        },
        {
          id: "demo-2-q-4",
          question_type: "rating",
          category: "ด้านประโยชน์และความพึงพอใจโดยรวม",
          question_text: "ความพึงพอใจโดยรวมต่อกิจกรรมนี้",
          is_overall: true,
          is_required: true,
          sort_order: 4,
          is_active: true
        },
        {
          id: "demo-2-q-5",
          question_type: "open_text",
          category: "",
          question_text: "สิ่งที่ประทับใจมากที่สุดในการเข้าร่วมกิจกรรมครั้งนี้",
          is_overall: false,
          is_required: true,
          min_length: 10,
          sort_order: 5,
          is_active: true
        },
        {
          id: "demo-2-q-6",
          question_type: "open_text",
          category: "",
          question_text: "ข้อเสนอแนะเพื่อพัฒนาการจัดกิจกรรมในครั้งต่อไป",
          is_overall: false,
          is_required: false,
          min_length: 0,
          sort_order: 6,
          is_active: true
        }
      ]
    },
    {
      id: "demo-3",
      code: "DEMO-03",
      title: "กิจกรรมเสวนาเปิดโลกอาชีพ (ปิดข้อมูลทั่วไปทุกช่อง — ซ่อนส่วนที่ 1 อัตโนมัติ)",
      organizer: "ชมรมวิชาการและพัฒนาศักยภาพนักศึกษา",
      event_date: "2026-12-25",
      location: "อาคารเรียนรวม 5 ห้อง 5201",
      academic_year: 2569,
      fiscal_year: 2570,
      target_count: 120,
      is_open: true,
      poster_url: "",
      collect_student_id: false,
      collect_faculty: false,
      collect_year_level: false,
      collect_gender: false,
      collect_role: false,
      questions: DEFAULT_QUESTIONS.map((q, idx) => ({
        ...q,
        id: `demo-3-q-${idx + 1}`,
        sort_order: idx + 1,
        is_active: true
      }))
    }
  ];

  // =========================================================================
  // Helpers สำหรับอ่านฟิลด์กิจกรรมและตรวจสอบช่วงเวลาเปิด–ปิดรับประเมิน
  // =========================================================================
  function isActivityManuallyOpen(act) {
    if (!act) return false;
    if (typeof act.is_open === "boolean") return act.is_open;
    if (typeof act.status === "string") return act.status.toLowerCase() === "open";
    return true;
  }

  function getActivityOpenAt(act) {
    return (
      (act &&
        (act.open_at ||
          act.eval_open_at ||
          act.start_at ||
          act.eval_start_at ||
          act.open_time ||
          act.start_time ||
          act.open_datetime)) ||
      null
    );
  }

  function getActivityCloseAt(act) {
    return (
      (act &&
        (act.close_at ||
          act.eval_close_at ||
          act.end_at ||
          act.eval_end_at ||
          act.close_time ||
          act.end_time ||
          act.close_datetime)) ||
      null
    );
  }

  function getActivityAvailability(act) {
    if (!act) {
      return { allowed: false, state: "not_found", reason: "ไม่พบกิจกรรมนี้ในระบบ" };
    }
    if (!isActivityManuallyOpen(act)) {
      return {
        allowed: false,
        state: "closed",
        reason: `กิจกรรม "${act.title}" ปิดรับการประเมินเรียบร้อยแล้ว ขอบคุณที่ให้ความสนใจ`
      };
    }

    const now = Date.now();
    const openAt = getActivityOpenAt(act);
    const closeAt = getActivityCloseAt(act);

    if (openAt) {
      const openMs = new Date(openAt).getTime();
      if (Number.isFinite(openMs) && now < openMs) {
        return {
          allowed: false,
          state: "scheduled",
          reason: `กิจกรรม "${act.title}" ยังไม่เปิดรับการประเมิน (จะเปิดรับวันที่ ${formatThaiDateTime(openAt)})`
        };
      }
    }

    if (closeAt) {
      const closeMs = new Date(closeAt).getTime();
      if (Number.isFinite(closeMs) && now > closeMs) {
        return {
          allowed: false,
          state: "expired",
          reason: `หมดเวลาทำแบบประเมินกิจกรรม "${act.title}" แล้ว (ปิดรับเมื่อวันที่ ${formatThaiDateTime(closeAt)})`
        };
      }
    }

    return { allowed: true, state: "open", reason: "" };
  }

  function getActivityCode(act) {
    return (act && (act.code || act.activity_code)) || "";
  }

  function getActivityOrganizer(act) {
    return (act && (act.organizer || act.organizer_unit || act.organization || act.department)) || "-";
  }

  function getActivityLocation(act) {
    return (act && (act.location || act.venue || act.place)) || "-";
  }

  function getActivityDate(act) {
    return (act && (act.event_date || act.activity_date || act.date)) || "";
  }

  function getGeneralFieldFlags(act) {
    const cfg = (act && (act.general_fields || act.form_config || act.fields_config || act)) || {};
    const pickBool = (keys, fallback) => {
      for (const k of keys) {
        if (typeof cfg[k] === "boolean") return cfg[k];
        if (act && typeof act[k] === "boolean") return act[k];
      }
      return fallback;
    };
    return {
      student_id: pickBool(["collect_student_id", "ask_student_id", "require_student_id", "student_id"], true),
      faculty: pickBool(["collect_faculty", "ask_faculty", "faculty"], true),
      year_level: pickBool(["collect_year_level", "ask_year_level", "year_level"], false),
      gender: pickBool(["collect_gender", "ask_gender", "gender"], false),
      role: pickBool(["collect_role", "collect_status", "ask_role", "ask_status", "role", "participant_role"], false)
    };
  }

  function normalizeQuestion(q, idx) {
    const rawType = String(q.section_type || q.question_type || q.type || "rating").toLowerCase();
    const isOpenText = /open|text|feedback|comment|suggest|essay|part_?3|sec_?3/.test(rawType);
    const isHidden = q.is_active === false || q.is_hidden === true || q.is_deleted === true;
    return {
      id: String(q.id || `q-${idx + 1}`),
      question_type: isOpenText ? "open_text" : "rating",
      category: String(q.category || q.category_name || q.section_name || q.group_name || "").trim(),
      question_text: String(q.question_text || q.text || q.label || q.title || "").trim(),
      is_overall: Boolean(q.is_overall || q.is_overall_question),
      is_required:
        typeof q.is_required === "boolean"
          ? q.is_required
          : typeof q.required === "boolean"
          ? q.required
          : !isOpenText,
      min_length: Number(q.min_length || 0),
      sort_order: Number(q.sort_order ?? q.order_index ?? q.display_order ?? idx + 1),
      is_active: !isHidden
    };
  }

  function getDeviceToken() {
    const key = "cspd_smart_eval_device_token";
    try {
      let token = localStorage.getItem(key);
      if (!token) {
        token =
          global.crypto && typeof global.crypto.randomUUID === "function"
            ? global.crypto.randomUUID()
            : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
        localStorage.setItem(key, token);
      }
      return token;
    } catch (_) {
      return `dev-${Date.now()}`;
    }
  }

  function getDeviceSlipKey(activityId) {
    return `cspd_eval_slip_${activityId}`;
  }

  function getSavedDeviceSlip(activityId) {
    try {
      const raw = localStorage.getItem(getDeviceSlipKey(activityId));
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveDeviceSlip(activityId, slipData) {
    try {
      localStorage.setItem(getDeviceSlipKey(activityId), JSON.stringify(slipData));
    } catch (_) {
      // ignore storage quota errors
    }
  }

  let selectedRatings = {};
  let isInitialized = false;
  let cachedSubmitRpcSpec = undefined;

  // =========================================================================
  // PublicApp Module
  // =========================================================================
  const PublicApp = {
    init() {
      if (isInitialized) return;
      isInitialized = true;

      const searchInput = $("public-search-input");
      if (searchInput) {
        searchInput.addEventListener("input", () => PublicApp.renderHomeCards());
      }

      const refreshBtn = $("btn-refresh-public");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => PublicApp.loadPublicActivities(true));
      }

      const demoBtn = $("btn-toggle-demo");
      if (demoBtn) {
        demoBtn.addEventListener("click", () => PublicApp.toggleDemoMode());
      }

      const backBtn = $("btn-back-home");
      if (backBtn) {
        backBtn.addEventListener("click", () => PublicApp.goHome());
      }

      const slipHomeBtn = $("btn-slip-home");
      if (slipHomeBtn) {
        slipHomeBtn.addEventListener("click", () => PublicApp.goHome());
      }

      const evalForm = $("eval-form");
      if (evalForm) {
        evalForm.addEventListener("submit", (e) => {
          e.preventDefault();
          PublicApp.handleSubmitEvaluation();
        });
      }
    },

    goHome(updateUrl = true) {
      if (updateUrl) {
        const cleanUrl = `${window.location.origin}${window.location.pathname}`;
        window.history.pushState({}, "", cleanUrl);
      }
      Utils.showView("home");
      PublicApp.renderHomeCards();
    },

    toggleDemoMode(forceValue) {
      State.isDemoMode = typeof forceValue === "boolean" ? forceValue : !State.isDemoMode;
      const banner = $("public-demo-banner");
      const btn = $("btn-toggle-demo");
      if (banner) banner.classList.toggle("hidden", !State.isDemoMode);
      if (btn) {
        btn.textContent = State.isDemoMode ? "กลับสู่ข้อมูลจริง" : "ดูตัวอย่างหน้าตาการ์ด (Demo)";
      }
      PublicApp.renderHomeCards();
    },

    async loadPublicActivities(showToastOnDone = false) {
      const loadingGrid = $("public-loading-grid");
      const cardsGrid = $("public-activities-grid");
      const emptyState = $("public-empty-state");

      if (loadingGrid) loadingGrid.classList.remove("hidden");
      if (cardsGrid) cardsGrid.classList.add("hidden");
      if (emptyState) emptyState.classList.add("hidden");

      if (!sb) {
        Utils.setConnectionStatus("error", "ไม่พบตัวเชื่อมต่อ Supabase");
        if (loadingGrid) loadingGrid.classList.add("hidden");
        if (emptyState) emptyState.classList.remove("hidden");
        return;
      }

      Utils.setConnectionStatus("connecting", "กำลังเชื่อมต่อ...");

      try {
        const { data, error } = await sb.from("activities").select("*");
        if (error) throw error;

        const openNow = (data || [])
          .filter((act) => getActivityAvailability(act).allowed)
          .sort((a, b) => String(getActivityDate(b)).localeCompare(String(getActivityDate(a))));

        State.publicActivities = openNow;
        Utils.setConnectionStatus("connected", "เชื่อมต่อกับฐานข้อมูลแล้ว");

        if (showToastOnDone) {
          Utils.showToast("อัปเดตรายการกิจกรรมเรียบร้อยแล้ว", "success");
        }
      } catch (err) {
        console.error("Load public activities error:", err);
        Utils.setConnectionStatus("error", "เชื่อมต่อฐานข้อมูลไม่สำเร็จ");
        Utils.showToast(`โหลดรายการกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
        State.publicActivities = [];
      } finally {
        if (loadingGrid) loadingGrid.classList.add("hidden");
        PublicApp.renderHomeCards();
      }
    },

    renderHomeCards() {
      const grid = $("public-activities-grid");
      const emptyState = $("public-empty-state");
      const countBadge = $("public-open-count");
      const searchInput = $("public-search-input");
      if (!grid) return;

      const sourceList = State.isDemoMode ? DEMO_ACTIVITIES : State.publicActivities;
      const keyword = (searchInput ? searchInput.value : "").trim().toLowerCase();

      const filtered = sourceList.filter((act) => {
        if (!keyword) return true;
        const haystack = [
          act.title,
          getActivityOrganizer(act),
          getActivityLocation(act),
          getActivityCode(act)
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(keyword);
      });

      if (countBadge) countBadge.textContent = String(filtered.length);

      if (!filtered.length) {
        grid.innerHTML = "";
        grid.classList.add("hidden");
        if (emptyState) emptyState.classList.remove("hidden");
        return;
      }

      if (emptyState) emptyState.classList.add("hidden");
      grid.classList.remove("hidden");

      grid.innerHTML = filtered
        .map((act) => {
          const code = getActivityCode(act);
          const organizer = getActivityOrganizer(act);
          const location = getActivityLocation(act);
          const dateText = formatThaiDate(getActivityDate(act));
          const closeAt = getActivityCloseAt(act);
          const fallbackSvg = getDefaultPosterSvg(act.title, organizer);
          const posterSrc = act.poster_url || act.cover_url || fallbackSvg;

          return `
            <article
              class="clean-card clean-card-hover overflow-hidden flex flex-col cursor-pointer group"
              data-open-activity="${escapeHtml(act.id)}"
            >
              <div class="poster-16-9">
                <img
                  src="${escapeHtml(posterSrc)}"
                  alt="${escapeHtml(act.title)}"
                  loading="lazy"
                  onerror="this.onerror=null;this.src='${fallbackSvg}';"
                />
                <div class="absolute top-3 left-3 flex items-center gap-1.5">
                  <span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-white/90 text-violet-700 shadow-sm">
                    เปิดรับประเมิน
                  </span>
                  ${
                    code
                      ? `<span class="px-2.5 py-1 rounded-full text-xs font-medium bg-violet-900/75 text-white">${escapeHtml(code)}</span>`
                      : ""
                  }
                </div>
              </div>

              <div class="p-5 flex-1 flex flex-col">
                <div class="text-xs font-medium text-pink-600 mb-1.5 line-clamp-1">
                  ${escapeHtml(organizer)}
                </div>
                <h3 class="text-base font-bold text-slate-800 group-hover:text-violet-700 transition-colors line-clamp-2 leading-snug mb-3">
                  ${escapeHtml(act.title)}
                </h3>

                <div class="mt-auto space-y-1.5 text-xs text-slate-500 pb-4 border-b border-violet-100/80">
                  <div class="flex items-center gap-2">
                    <span class="text-violet-500">📅</span>
                    <span>${escapeHtml(dateText)}</span>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="text-pink-500">📍</span>
                    <span class="line-clamp-1">${escapeHtml(location)}</span>
                  </div>
                  ${
                    closeAt
                      ? `
                        <div class="flex items-center gap-2 text-amber-700 font-medium">
                          <span>⏰</span>
                          <span>ปิดรับ: ${escapeHtml(formatThaiDateTime(closeAt))}</span>
                        </div>
                      `
                      : ""
                  }
                </div>

                <button
                  type="button"
                  class="btn-primary w-full py-2.5 px-4 mt-4 text-sm flex items-center justify-center gap-2"
                >
                  <span>ทำแบบประเมินกิจกรรม</span>
                  <span aria-hidden="true">→</span>
                </button>
              </div>
            </article>
          `;
        })
        .join("");

      grid.querySelectorAll("[data-open-activity]").forEach((card) => {
        card.addEventListener("click", () => {
          const actId = card.getAttribute("data-open-activity");
          PublicApp.openActivity(actId, true);
        });
      });
    },

    // =======================================================================
    // โหลดและเปิดหน้าทำแบบประเมิน (รองรับทั้ง Direct Link ?id=UUID และคลิกการ์ด)
    // =======================================================================
    async openActivity(activityId, pushUrl = false) {
      if (!activityId) return;

      if (pushUrl) {
        const nextUrl = Utils.buildEvalUrl(activityId);
        window.history.pushState({ activityId }, "", nextUrl);
      }

      Utils.showView("evaluate");

      const loadingEl = $("eval-loading");
      const closedEl = $("eval-closed-state");
      const formWrap = $("eval-form-container");
      if (loadingEl) loadingEl.classList.remove("hidden");
      if (closedEl) closedEl.classList.add("hidden");
      if (formWrap) formWrap.classList.add("hidden");

      selectedRatings = {};

      const demoItem = DEMO_ACTIVITIES.find((d) => d.id === activityId);
      if (demoItem) {
        State.currentActivity = demoItem;
        State.currentQuestions = demoItem.questions.map(normalizeQuestion).filter((q) => q.is_active);
        if (loadingEl) loadingEl.classList.add("hidden");
        PublicApp.renderEvaluationForm();
        return;
      }

      if (!sb) {
        PublicApp.showClosedState("ไม่สามารถเชื่อมต่อฐานข้อมูล Supabase ได้ในขณะนี้");
        return;
      }

      try {
        const payload = await PublicApp.fetchActivityWithQuestions(activityId);
        if (!payload || !payload.activity) {
          PublicApp.showClosedState("ไม่พบกิจกรรมนี้ หรือกิจกรรมอาจถูกลบออกจากระบบแล้ว");
          return;
        }

        const availability = getActivityAvailability(payload.activity);
        if (!availability.allowed) {
          PublicApp.showClosedState(availability.reason);
          return;
        }

        const activeQuestions = (payload.questions || [])
          .map(normalizeQuestion)
          .filter((q) => q.is_active)
          .sort((a, b) => a.sort_order - b.sort_order);

        State.currentActivity = payload.activity;
        State.currentQuestions = activeQuestions;

        const flags = getGeneralFieldFlags(payload.activity);
        if (!flags.student_id) {
          const prevSlip = getSavedDeviceSlip(payload.activity.id);
          if (prevSlip) {
            if (loadingEl) loadingEl.classList.add("hidden");
            Utils.showToast("อุปกรณ์นี้ได้ส่งแบบประเมินกิจกรรมนี้ไปแล้ว", "info");
            PublicApp.renderSlip(prevSlip);
            return;
          }
        }

        if (loadingEl) loadingEl.classList.add("hidden");
        PublicApp.renderEvaluationForm();
      } catch (err) {
        console.error("Open activity error:", err);
        PublicApp.showClosedState(`ไม่สามารถโหลดแบบประเมินได้: ${err.message || "กรุณาลองใหม่อีกครั้ง"}`);
      }
    },

    async fetchActivityWithQuestions(activityId) {
      let rpcData = null;

      const tryRpc = await sb.rpc("get_activity_for_evaluation", { p_activity_id: activityId });
      if (!tryRpc.error && tryRpc.data) {
        rpcData = tryRpc.data;
      } else if (tryRpc.error && tryRpc.error.code === "PGRST202") {
        const retryRpc = await sb.rpc("get_activity_for_evaluation", { activity_id: activityId });
        if (!retryRpc.error && retryRpc.data) {
          rpcData = retryRpc.data;
        }
      }

      if (rpcData) {
        if (rpcData.activity) {
          return {
            activity: rpcData.activity,
            questions: Array.isArray(rpcData.questions) ? rpcData.questions : []
          };
        }
        if (Array.isArray(rpcData) && rpcData.length > 0 && rpcData[0].activity) {
          return { activity: rpcData[0].activity, questions: rpcData[0].questions || [] };
        }
      }

      const { data: act, error: actErr } = await sb
        .from("activities")
        .select("*")
        .eq("id", activityId)
        .maybeSingle();

      if (actErr) throw actErr;
      if (!act) return null;

      let questions = [];
      const qRes = await sb.from("activity_questions").select("*").eq("activity_id", activityId);
      if (!qRes.error && Array.isArray(qRes.data)) {
        questions = qRes.data;
      } else {
        const altRes = await sb.from("questions").select("*").eq("activity_id", activityId);
        if (!altRes.error && Array.isArray(altRes.data)) {
          questions = altRes.data;
        }
      }

      return { activity: act, questions };
    },

    showClosedState(message) {
      const loadingEl = $("eval-loading");
      const closedEl = $("eval-closed-state");
      const msgEl = $("eval-closed-message");
      const formWrap = $("eval-form-container");
      if (loadingEl) loadingEl.classList.add("hidden");
      if (formWrap) formWrap.classList.add("hidden");
      if (msgEl) msgEl.textContent = message;
      if (closedEl) closedEl.classList.remove("hidden");
    },

    // =======================================================================
    // เรนเดอร์ฟอร์มประเมิน 3 ส่วนแบบ Dynamic
    // =======================================================================
    renderEvaluationForm() {
      const act = State.currentActivity;
      const questions = State.currentQuestions || [];
      if (!act) return;

      const formWrap = $("eval-form-container");
      if (formWrap) formWrap.classList.remove("hidden");

      const organizer = getActivityOrganizer(act);
      const location = getActivityLocation(act);
      const code = getActivityCode(act);
      const dateText = formatThaiDate(getActivityDate(act));
      const closeAt = getActivityCloseAt(act);
      const fallbackSvg = getDefaultPosterSvg(act.title, organizer);

      const posterImg = $("eval-poster-img");
      if (posterImg) {
        posterImg.src = act.poster_url || act.cover_url || fallbackSvg;
        posterImg.alt = act.title;
        posterImg.onerror = () => {
          posterImg.onerror = null;
          posterImg.src = fallbackSvg;
        };
      }

      const codeBadge = $("eval-badge-code");
      if (codeBadge) {
        codeBadge.textContent = code || "แบบประเมินออนไลน์";
        codeBadge.classList.toggle("hidden", !code);
      }

      const yearBadge = $("eval-badge-year");
      if (yearBadge) {
        yearBadge.textContent = act.academic_year ? `ปีการศึกษา ${act.academic_year}` : "";
        yearBadge.classList.toggle("hidden", !act.academic_year);
      }

      const titleEl = $("eval-title");
      if (titleEl) titleEl.textContent = act.title;

      const metaEl = $("eval-meta");
      if (metaEl) {
        metaEl.innerHTML = `
          <span>🏛️ ${escapeHtml(organizer)}</span>
          <span class="hidden sm:inline text-violet-300">•</span>
          <span>📅 ${escapeHtml(dateText)}</span>
          <span class="hidden sm:inline text-violet-300">•</span>
          <span>📍 ${escapeHtml(location)}</span>
          ${
            closeAt
              ? `<span class="hidden sm:inline text-violet-300">•</span><span class="text-amber-700 font-medium">⏰ ปิดรับ: ${escapeHtml(formatThaiDateTime(closeAt))}</span>`
              : ""
          }
        `;
      }

      const flags = getGeneralFieldFlags(act);
      const hasAnyGeneral = Object.values(flags).some(Boolean);
      const secGeneral = $("eval-section-general");
      const generalFieldsWrap = $("eval-general-fields");

      if (secGeneral) secGeneral.classList.toggle("hidden", !hasAnyGeneral);

      if (generalFieldsWrap) {
        if (!hasAnyGeneral) {
          generalFieldsWrap.innerHTML = "";
        } else {
          const blocks = [];

          if (flags.student_id) {
            blocks.push(`
              <div id="wrap-field-student-id">
                <div class="flex items-center justify-between mb-1.5">
                  <label for="input-student-id" class="block text-sm font-semibold text-slate-700">
                    รหัสนักศึกษา (8 หลัก) <span class="text-rose-500">*</span>
                  </label>
                  <span id="student-id-counter" class="text-xs font-medium text-slate-400">0 / 8 หลัก</span>
                </div>
                <input
                  id="input-student-id"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  maxlength="8"
                  placeholder="กรอกตัวเลข 8 หลัก เช่น 67101234"
                  class="cspd-input tracking-wider font-medium"
                />
                <p class="text-xs text-slate-500 mt-1">
                  ใช้สำหรับยืนยันสิทธิ์การประเมินและป้องกันการตอบซ้ำเท่านั้น (ปกปิดตัวตนจากผลคะแนน 100%)
                </p>
              </div>
            `);
          }

          if (flags.faculty) {
            const opts = FACULTIES.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join("");
            blocks.push(`
              <div id="wrap-field-faculty">
                <label for="input-faculty" class="block text-sm font-semibold text-slate-700 mb-1.5">
                  สำนักวิชา / วิทยาลัย <span class="text-rose-500">*</span>
                </label>
                <select id="input-faculty" class="cspd-input">
                  <option value="">-- เลือกสำนักวิชา / วิทยาลัย --</option>
                  ${opts}
                </select>
              </div>
            `);
          }

          if (flags.year_level) {
            const opts = YEAR_LEVELS.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join("");
            blocks.push(`
              <div id="wrap-field-year-level">
                <label for="input-year-level" class="block text-sm font-semibold text-slate-700 mb-1.5">
                  ชั้นปี <span class="text-rose-500">*</span>
                </label>
                <select id="input-year-level" class="cspd-input">
                  <option value="">-- เลือกชั้นปี --</option>
                  ${opts}
                </select>
              </div>
            `);
          }

          if (flags.gender) {
            const opts = GENDERS.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
            blocks.push(`
              <div id="wrap-field-gender">
                <label for="input-gender" class="block text-sm font-semibold text-slate-700 mb-1.5">
                  เพศ <span class="text-rose-500">*</span>
                </label>
                <select id="input-gender" class="cspd-input">
                  <option value="">-- เลือกเพศ --</option>
                  ${opts}
                </select>
              </div>
            `);
          }

          if (flags.role) {
            const opts = PARTICIPANT_ROLES.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("");
            blocks.push(`
              <div id="wrap-field-role">
                <label for="input-role" class="block text-sm font-semibold text-slate-700 mb-1.5">
                  สถานะผู้เข้าร่วม <span class="text-rose-500">*</span>
                </label>
                <select id="input-role" class="cspd-input">
                  <option value="">-- เลือกสถานะ --</option>
                  ${opts}
                </select>
              </div>
            `);
          }

          generalFieldsWrap.innerHTML = blocks.join("");

          const sidInput = $("input-student-id");
          const sidCounter = $("student-id-counter");
          if (sidInput && sidCounter) {
            sidInput.addEventListener("input", () => {
              const cleaned = sidInput.value.replace(/\D/g, "").slice(0, 8);
              if (sidInput.value !== cleaned) sidInput.value = cleaned;
              sidCounter.textContent = `${cleaned.length} / 8 หลัก`;
              sidCounter.className =
                cleaned.length === 8
                  ? "text-xs font-semibold text-emerald-600"
                  : "text-xs font-medium text-slate-400";
              sidInput.classList.remove("input-error");
            });
          }

          ["input-faculty", "input-year-level", "input-gender", "input-role"].forEach((id) => {
            const el = $(id);
            if (el) el.addEventListener("change", () => el.classList.remove("input-error"));
          });
        }
      }

      const ratingStep = hasAnyGeneral ? 2 : 1;
      const openStep = hasAnyGeneral ? 3 : 2;
      const ratingStepBadge = $("eval-rating-step-badge");
      const openStepBadge = $("eval-open-step-badge");
      if (ratingStepBadge) ratingStepBadge.textContent = `ส่วนที่ ${ratingStep}`;
      if (openStepBadge) openStepBadge.textContent = `ส่วนที่ ${openStep}`;

      const ratingQuestions = questions.filter((q) => q.question_type === "rating");
      const ratingContainer = $("eval-rating-questions");
      const secRating = $("eval-section-rating");

      if (secRating) secRating.classList.toggle("hidden", ratingQuestions.length === 0);

      if (ratingContainer) {
        const hasCategories = ratingQuestions.some((q) => q.category);
        let html = "";
        let lastCat = null;

        ratingQuestions.forEach((q, idx) => {
          if (hasCategories && q.category && q.category !== lastCat) {
            lastCat = q.category;
            html += `
              <div class="pt-2 pb-1">
                <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-50 border border-violet-200 text-xs font-bold text-violet-700">
                  <span>✦</span>
                  <span>${escapeHtml(q.category)}</span>
                </div>
              </div>
            `;
          }

          const buttonsHtml = [1, 2, 3, 4, 5]
            .map(
              (score) => `
                <button
                  type="button"
                  class="rating-btn"
                  data-qid="${escapeHtml(q.id)}"
                  data-score="${score}"
                  aria-label="ให้คะแนน ${score} (${RATING_LABELS[score]})"
                >
                  <span class="rating-num">${score}</span>
                  <span class="rating-label">${RATING_LABELS[score]}</span>
                </button>
              `
            )
            .join("");

          html += `
            <div
              id="wrap-q-${escapeHtml(q.id)}"
              class="p-4 rounded-2xl bg-white/90 border border-violet-100 transition-all"
            >
              <div class="flex items-start gap-2.5 mb-3">
                <span class="w-6 h-6 rounded-full bg-pastel-gradient text-violet-700 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                  ${idx + 1}
                </span>
                <div class="flex-1 text-sm sm:text-base font-medium text-slate-800 leading-snug">
                  ${escapeHtml(q.question_text)}
                  ${q.is_required ? '<span class="text-rose-500 ml-0.5">*</span>' : ""}
                  ${
                    q.is_overall
                      ? '<span class="ml-1.5 inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-pink-50 text-pink-600 border border-pink-200">ข้อภาพรวม</span>'
                      : ""
                  }
                </div>
              </div>
              <div class="rating-group">${buttonsHtml}</div>
            </div>
          `;
        });

        ratingContainer.innerHTML = html;

        ratingContainer.querySelectorAll(".rating-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const qid = btn.getAttribute("data-qid");
            const score = Number(btn.getAttribute("data-score"));
            selectedRatings[qid] = score;

            const wrap = $(`wrap-q-${qid}`);
            if (wrap) {
              wrap.classList.remove("field-error-ring");
              wrap.querySelectorAll(".rating-btn").forEach((b) => {
                b.classList.toggle("is-selected", Number(b.getAttribute("data-score")) === score);
              });
            }
            PublicApp.updateRatingProgress(ratingQuestions);
          });
        });

        PublicApp.updateRatingProgress(ratingQuestions);
      }

      const openQuestions = questions.filter((q) => q.question_type === "open_text");
      const openContainer = $("eval-open-questions");
      const secOpen = $("eval-section-open");

      if (secOpen) secOpen.classList.toggle("hidden", openQuestions.length === 0);

      if (openContainer) {
        openContainer.innerHTML = openQuestions
          .map((q, idx) => {
            const minLen = Number(q.min_length || 0);
            const showCounter = q.is_required || minLen > 0;
            return `
              <div id="wrap-q-${escapeHtml(q.id)}" class="space-y-1.5">
                <div class="flex items-start justify-between gap-2">
                  <label for="input-open-${escapeHtml(q.id)}" class="block text-sm font-semibold text-slate-700 leading-snug">
                    ${idx + 1}. ${escapeHtml(q.question_text)}
                    ${q.is_required ? '<span class="text-rose-500">*</span>' : '<span class="text-xs font-normal text-slate-400 ml-1">(ไม่บังคับ)</span>'}
                  </label>
                  ${
                    showCounter
                      ? `<span id="counter-open-${escapeHtml(q.id)}" class="text-xs font-medium text-slate-400 shrink-0">0${minLen > 0 ? ` / ขั้นต่ำ ${minLen}` : ""} ตัวอักษร</span>`
                      : ""
                  }
                </div>
                <textarea
                  id="input-open-${escapeHtml(q.id)}"
                  rows="3"
                  placeholder="พิมพ์ความคิดเห็นหรือข้อเสนอแนะของคุณที่นี่..."
                  class="cspd-input resize-y"
                ></textarea>
              </div>
            `;
          })
          .join("");

        openQuestions.forEach((q) => {
          const ta = $(`input-open-${q.id}`);
          const counter = $(`counter-open-${q.id}`);
          const minLen = Number(q.min_length || 0);
          if (ta) {
            ta.addEventListener("input", () => {
              ta.classList.remove("input-error");
              if (counter) {
                const len = ta.value.trim().length;
                counter.textContent = `${len}${minLen > 0 ? ` / ขั้นต่ำ ${minLen}` : ""} ตัวอักษร`;
                if (minLen > 0) {
                  counter.className =
                    len >= minLen
                      ? "text-xs font-semibold text-emerald-600 shrink-0"
                      : "text-xs font-medium text-amber-600 shrink-0";
                }
              }
            });
          }
        });
      }
    },

    updateRatingProgress(ratingQuestions) {
      const badge = $("eval-rating-progress");
      if (!badge) return;
      const total = ratingQuestions.length;
      const answered = ratingQuestions.filter((q) => Number.isFinite(selectedRatings[q.id])).length;
      badge.textContent = `ประเมินแล้ว ${answered} / ${total} ข้อ`;
      badge.className =
        answered === total && total > 0
          ? "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
          : "px-3 py-1 rounded-full text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200";
    },

    // =======================================================================
    // ตรวจสอบข้อมูลและส่งคำตอบ (พร้อม Auto-Discover พารามิเตอร์ของ submit_evaluation)
    // =======================================================================
    async handleSubmitEvaluation() {
      const act = State.currentActivity;
      const questions = State.currentQuestions || [];
      if (!act) return;

      if (!String(act.id).startsWith("demo-")) {
        const availability = getActivityAvailability(act);
        if (!availability.allowed) {
          PublicApp.showClosedState(availability.reason);
          return;
        }
      }

      const flags = getGeneralFieldFlags(act);
      let firstInvalidEl = null;
      const markInvalid = (el, msg) => {
        if (el) el.classList.add("input-error", "field-error-ring");
        if (!firstInvalidEl) {
          firstInvalidEl = el;
          Utils.showToast(msg, "warning");
        }
      };

      let studentId = null;
      let faculty = null;
      let yearLevel = null;
      let gender = null;
      let role = null;

      if (flags.student_id) {
        const el = $("input-student-id");
        studentId = el ? el.value.trim() : "";
        if (!/^\d{8}$/.test(studentId)) {
          markInvalid(el, "กรุณากรอกรหัสนักศึกษาเป็นตัวเลขให้ครบ 8 หลัก");
        }
      }

      if (flags.faculty) {
        const el = $("input-faculty");
        faculty = el ? el.value.trim() : "";
        if (!faculty) markInvalid(el, "กรุณาเลือกสำนักวิชา / วิทยาลัย");
      }

      if (flags.year_level) {
        const el = $("input-year-level");
        yearLevel = el ? el.value.trim() : "";
        if (!yearLevel) markInvalid(el, "กรุณาเลือกชั้นปี");
      }

      if (flags.gender) {
        const el = $("input-gender");
        gender = el ? el.value.trim() : "";
        if (!gender) markInvalid(el, "กรุณาเลือกเพศ");
      }

      if (flags.role) {
        const el = $("input-role");
        role = el ? el.value.trim() : "";
        if (!role) markInvalid(el, "กรุณาเลือกสถานะผู้เข้าร่วม");
      }

      const answersPayload = [];
      const ratingAnswers = [];
      const openAnswers = [];

      const ratingQuestions = questions.filter((q) => q.question_type === "rating");
      ratingQuestions.forEach((q, idx) => {
        const score = selectedRatings[q.id];
        const wrap = $(`wrap-q-${q.id}`);
        if (q.is_required && !Number.isFinite(score)) {
          markInvalid(wrap, `กรุณาให้คะแนนความพึงพอใจข้อที่ ${idx + 1}`);
        } else if (Number.isFinite(score)) {
          const item = {
            question_id: String(q.id),
            score,
            rating_value: score,
            rating: score,
            score_value: score
          };
          answersPayload.push(item);
          ratingAnswers.push(item);
        }
      });

      const openQuestions = questions.filter((q) => q.question_type === "open_text");
      openQuestions.forEach((q, idx) => {
        const ta = $(`input-open-${q.id}`);
        const text = ta ? ta.value.trim() : "";
        const minLen = Number(q.min_length || 0);
        if (q.is_required && !text) {
          markInvalid(ta, `กรุณากรอกข้อเสนอแนะข้อที่ ${idx + 1}`);
        } else if (minLen > 0 && (q.is_required || text.length > 0) && text.length < minLen) {
          markInvalid(ta, `กรุณากรอกข้อเสนอแนะข้อที่ ${idx + 1} อย่างน้อย ${minLen} ตัวอักษร`);
        } else if (text) {
          const item = {
            question_id: String(q.id),
            text_value: text,
            answer_text: text,
            text_answer: text,
            open_text: text
          };
          answersPayload.push(item);
          openAnswers.push(item);
        }
      });

      if (firstInvalidEl) {
        firstInvalidEl.scrollIntoView({ behavior: "smooth", block: "center" });
        if (typeof firstInvalidEl.focus === "function") firstInvalidEl.focus();
        return;
      }

      const submitBtn = $("btn-submit-eval");
      const originalBtnText = submitBtn ? submitBtn.innerHTML : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = "<span>กำลังบันทึกแบบประเมิน...</span>";
      }

      try {
        let slipCode = Utils.generateDemoSlipCode();
        let submittedAt = new Date().toISOString();

        if (!String(act.id).startsWith("demo-")) {
          if (!sb) throw new Error("ไม่พบการเชื่อมต่อ Supabase");

          const rpcResultRaw = await PublicApp.callSubmitRpc({
            activityId: act.id,
            studentId,
            faculty,
            yearLevel,
            gender,
            role,
            answersPayload,
            ratingAnswers,
            openAnswers
          });

          const rpcResult = Array.isArray(rpcResultRaw) ? rpcResultRaw[0] : rpcResultRaw;
          if (rpcResult) {
            if (typeof rpcResult === "string") {
              slipCode = rpcResult;
            } else {
              slipCode =
                rpcResult.slip_code ||
                rpcResult.reference_code ||
                rpcResult.ref_code ||
                rpcResult.code ||
                slipCode;
              submittedAt = rpcResult.submitted_at || rpcResult.created_at || submittedAt;
            }
          }
        }

        const slipData = {
          activityId: act.id,
          title: act.title,
          organizer: getActivityOrganizer(act),
          slipCode,
          submittedAt,
          studentId: flags.student_id ? studentId : null
        };

        if (!String(act.id).startsWith("demo-")) {
          saveDeviceSlip(act.id, slipData);
        }

        Utils.showToast("ส่งแบบประเมินเรียบร้อยแล้ว ขอบคุณสำหรับความคิดเห็นครับ", "success");
        PublicApp.renderSlip(slipData);
      } catch (err) {
        console.error("Submit evaluation error:", err);
        const rawMsg = String((err && err.message) || err || "");
        if (
          rawMsg.includes("23505") ||
          rawMsg.toLowerCase().includes("duplicate") ||
          rawMsg.toLowerCase().includes("already") ||
          rawMsg.includes("ซ้ำ") ||
          rawMsg.includes("เคยประเมิน")
        ) {
          Utils.showToast("รหัสนักศึกษานี้ได้ส่งแบบประเมินกิจกรรมนี้ไปแล้ว ไม่สามารถส่งซ้ำได้", "warning", 5000);
        } else {
          Utils.showToast(`บันทึกไม่สำเร็จ: ${rawMsg || "กรุณาลองใหม่อีกครั้ง"}`, "error", 5500);
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = originalBtnText;
        }
      }
    },

    async discoverSubmitRpcSpec() {
      if (cachedSubmitRpcSpec !== undefined) return cachedSubmitRpcSpec;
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
          cachedSubmitRpcSpec = null;
          return null;
        }
        const spec = await res.json();
        const paths = (spec && spec.paths) || {};
        let rpcPath = paths["/rpc/submit_evaluation"] ? "/rpc/submit_evaluation" : null;
        if (!rpcPath) {
          rpcPath = Object.keys(paths).find((p) => /^\/rpc\/.*submit.*eval/i.test(p)) || null;
        }
        if (!rpcPath || !paths[rpcPath] || !paths[rpcPath].post) {
          cachedSubmitRpcSpec = null;
          return null;
        }

        const postDef = paths[rpcPath].post;
        const bodyParam = (postDef.parameters || []).find((p) => p.in === "body" && p.schema);
        const props = (bodyParam && bodyParam.schema && bodyParam.schema.properties) || {};
        cachedSubmitRpcSpec = {
          rpcName: rpcPath.replace(/^\/rpc\//, ""),
          paramNames: Object.keys(props)
        };
        return cachedSubmitRpcSpec;
      } catch (err) {
        console.warn("OpenAPI RPC discovery skipped:", err);
        cachedSubmitRpcSpec = null;
        return null;
      }
    },

    buildArgsForParamNames(paramNames, ctx) {
      const demographicsObj = {
        faculty: ctx.faculty,
        year_level: ctx.yearLevel,
        gender: ctx.gender,
        role: ctx.role,
        status: ctx.role,
        participant_role: ctx.role,
        participant_status: ctx.role
      };
      const deviceToken = getDeviceToken();
      const args = {};

      paramNames.forEach((rawName) => {
        const key = String(rawName).toLowerCase();
        if (/activity/.test(key)) {
          args[rawName] = ctx.activityId;
        } else if (/student/.test(key)) {
          args[rawName] = ctx.studentId;
        } else if (/faculty/.test(key)) {
          args[rawName] = ctx.faculty;
        } else if (/year/.test(key)) {
          args[rawName] = ctx.yearLevel;
        } else if (/gender|sex/.test(key)) {
          args[rawName] = ctx.gender;
        } else if (/demo|general|respondent_info|meta|profile/.test(key)) {
          args[rawName] = demographicsObj;
        } else if (/role|status|participant_type|respondent_type/.test(key)) {
          args[rawName] = ctx.role;
        } else if (/rating|score/.test(key)) {
          args[rawName] = ctx.ratingAnswers;
        } else if (/open|text|feedback|comment/.test(key)) {
          args[rawName] = ctx.openAnswers;
        } else if (/answer|response|item/.test(key)) {
          args[rawName] = ctx.answersPayload;
        } else if (/device|finger|client|token|hash|browser/.test(key)) {
          args[rawName] = deviceToken;
        } else if (/slip|ref/.test(key)) {
          args[rawName] = Utils.generateDemoSlipCode();
        } else {
          args[rawName] = null;
        }
      });

      return args;
    },

    async callSubmitRpc(ctx) {
      // 1) ตรวจจับพารามิเตอร์จริงจาก OpenAPI ของ Supabase ก่อน (แม่นยำที่สุด)
      const discovered = await PublicApp.discoverSubmitRpcSpec();
      if (discovered && discovered.paramNames && discovered.paramNames.length > 0) {
        const exactArgs = PublicApp.buildArgsForParamNames(discovered.paramNames, ctx);
        const resExact = await sb.rpc(discovered.rpcName, exactArgs);
        if (!resExact.error) return resExact.data;
        if (resExact.error.code !== "PGRST202") throw resExact.error;
      }

      // 2) Fallback: ลองชุดพารามิเตอร์มาตรฐานที่เป็นไปได้ทีละชุด
      const deviceToken = getDeviceToken();
      const demographicsObj = {
        faculty: ctx.faculty,
        year_level: ctx.yearLevel,
        gender: ctx.gender,
        role: ctx.role,
        status: ctx.role
      };

      const candidatePayloads = [
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_participant_role: ctx.role,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_participant_status: ctx.role,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_respondent_status: ctx.role,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_demographics: demographicsObj,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_general_info: demographicsObj,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_role: ctx.role,
          p_device_hash: deviceToken,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_status: ctx.role,
          p_device_hash: deviceToken,
          p_answers: ctx.answersPayload
        },
        {
          p_activity_id: ctx.activityId,
          p_student_id: ctx.studentId,
          p_faculty: ctx.faculty,
          p_year_level: ctx.yearLevel,
          p_gender: ctx.gender,
          p_role: ctx.role,
          p_answers: ctx.answersPayload
        }
      ];

      let lastErr = null;
      for (const payload of candidatePayloads) {
        const res = await sb.rpc("submit_evaluation", payload);
        if (!res.error) return res.data;
        lastErr = res.error;
        if (res.error.code !== "PGRST202") throw res.error;
      }

      throw lastErr || new Error("ไม่พบฟังก์ชัน submit_evaluation ที่ตรงกับพารามิเตอร์ใน Supabase");
    },

    // =======================================================================
    // แสดงหน้าจอยืนยัน Digital Slip
    // =======================================================================
    renderSlip(slip) {
      const titleEl = $("slip-activity-title");
      const orgEl = $("slip-organizer");
      const refEl = $("slip-ref-code");
      const timeEl = $("slip-submitted-at");
      const studentRow = $("slip-student-row");
      const studentEl = $("slip-student-id");

      if (titleEl) titleEl.textContent = slip.title || "-";
      if (orgEl) orgEl.textContent = slip.organizer || "-";
      if (refEl) refEl.textContent = slip.slipCode || "-";
      if (timeEl) timeEl.textContent = formatThaiDateTime(slip.submittedAt);

      if (studentRow && studentEl) {
        const hasSid = Boolean(slip.studentId);
        studentRow.classList.toggle("hidden", !hasSid);
        studentEl.textContent = slip.studentId || "";
      }

      Utils.showView("slip");
    }
  };

  global.CSPD.PublicApp = PublicApp;
})(window);
