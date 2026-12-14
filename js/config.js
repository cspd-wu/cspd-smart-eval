/* ==========================================================================
   CSPD Smart Eval — Configuration, Constants, Shared State & Core Utilities
   ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์
   ========================================================================== */

(function (global) {
  "use strict";

  const CONFIG = {
    APP_NAME: "CSPD Smart Eval",
    ORG_NAME: "ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์",
    SUPABASE_URL: "https://nddrwzqwpszwiyxkcrbu.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ndiWsaYa5_EnUX39oYtkeQ_xyROgB7P",
    POSTER_BUCKET: "activity-posters",
    MAX_POSTER_BYTES: 150 * 1024, // 150 KB
    FEEDBACK_PAGE_SIZE: 30,
    DEFAULT_KPI_PASS_SCORE: 3.51
  };
// รายชื่อ 18 สำนักวิชา / วิทยาลัย มหาวิทยาลัยวลัยลักษณ์
  const FACULTIES = [
    "การจัดการ",
    "การบัญชีและการเงิน",
    "เทคโนโลยีการเกษตรและอุตสาหกรรมอาหาร",
    "นิติศาสตร์",
    "พยาบาลศาสตร์",
    "แพทยศาสตร์",
    "เภสัชศาสตร์",
    "รัฐศาสตร์และรัฐประศาสนศาสตร์",
    "วิทยาศาสตร์",
    "วิศวกรรมศาสตร์และเทคโนโลยี",
    "ศิลปศาสตร์",
    "ศึกษาศาสตร์",
    "สถาปัตยกรรมศาสตร์และการออกแบบ",
    "สหเวชศาสตร์",
    "สาธารณสุขศาสตร์",
    "สารสนเทศศาสตร์",
    "วิทยาลัยทันตแพทยศาสตร์นานาชาติ",
    "วิทยาลัยสัตวแพทยศาสตร์อัครราชกุมารี"
  ];

  const YEAR_LEVELS = [
    "ชั้นปีที่ 1",
    "ชั้นปีที่ 2",
    "ชั้นปีที่ 3",
    "ชั้นปีที่ 4",
    "ชั้นปีที่ 5",
    "ชั้นปีที่ 6",
    "บัณฑิตศึกษา"
  ];

  const GENDERS = ["ชาย", "หญิง", "LGBTQ+", "ไม่ระบุ"];

  const PARTICIPANT_ROLES = ["นักศึกษา", "บุคลากร", "ศิษย์เก่า / บุคคลทั่วไป"];

  const RATING_LABELS = {
    1: "น้อยที่สุด",
    2: "น้อย",
    3: "ปานกลาง",
    4: "มาก",
    5: "มากที่สุด"
  };

  // ชุดคำถามมาตรฐาน (Template กลาง)
  const DEFAULT_QUESTIONS = [
    {
      question_type: "rating",
      category: "",
      question_text: "ประโยชน์ที่ได้รับจากกิจกรรมตามวัตถุประสงค์ของกิจกรรม",
      is_overall: false,
      is_required: true,
      min_length: 0
    },
    {
      question_type: "rating",
      category: "",
      question_text: "ความพึงพอใจต่อวัน เวลา ที่จัดกิจกรรม",
      is_overall: false,
      is_required: true,
      min_length: 0
    },
    {
      question_type: "rating",
      category: "",
      question_text: "ความพึงพอใจต่อสถานที่จัดกิจกรรม",
      is_overall: false,
      is_required: true,
      min_length: 0
    },
    {
      question_type: "rating",
      category: "",
      question_text: "ความพึงพอใจต่อรูปแบบกิจกรรม",
      is_overall: false,
      is_required: true,
      min_length: 0
    },
    {
      question_type: "rating",
      category: "",
      question_text: "ความพึงพอใจโดยรวมต่อกิจกรรมนี้",
      is_overall: true,
      is_required: true,
      min_length: 0
    },
    {
      question_type: "open_text",
      category: "",
      question_text: "ประโยชน์ที่ได้รับจากกิจกรรมนี้",
      is_overall: false,
      is_required: false,
      min_length: 0
    },
    {
      question_type: "open_text",
      category: "",
      question_text: "ข้อเสนอแนะเพิ่มเติม (ถ้ามี)",
      is_overall: false,
      is_required: false,
      min_length: 0
    }
  ];

  const THAI_MONTHS_FULL = [
    "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
    "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
  ];

  const THAI_MONTHS_SHORT = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
  ];

  // คำที่ถือว่าเป็นข้อความว่างสำหรับการคัดกรองอัตโนมัติ
  const NOISE_FEEDBACK_SET = new Set([
    "", "-", "--", "---", ".", "..", "...", "/", "\\", "_", "?", "!", "0",
    "ไม่มี", "ไม่มีครับ", "ไม่มีค่ะ", "ไม่มีคะ", "ไม่มีจ้า", "ไม่มีคับ",
    "ไม่มีข้อเสนอแนะ", "ไม่มีข้อเสนอแนะเพิ่มเติม", "ไม่มีเพิ่มเติม",
    "ไม่", "ไม่ทราบ", "ไม่ระบุ", "ไม่บอก", "none", "no", "n/a", "na", "null", "nil"
  ]);

  // เริ่มต้นเชื่อมต่อ Supabase Client
  let supabaseClient = null;
  if (global.supabase && typeof global.supabase.createClient === "function") {
    supabaseClient = global.supabase.createClient(
      CONFIG.SUPABASE_URL,
      CONFIG.SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );
  }

  // สถานะกลางของแอปพลิเคชัน
  const State = {
    activeView: "home",
    activeAdminTab: "activities",
    user: null,
    profile: null,
    staffList: [],
    publicActivities: [],
    isDemoMode: false,
    currentActivity: null,
    currentQuestions: [],
    adminActivities: [],
    editingActivityId: null,
    editingQuestions: [],
    editingHasResponses: false,
    editingPosterFile: null,
    currentReport: null,
    currentAnnual: null,
    customLogoDataUrl: localStorage.getItem("cspd_report_logo") || ""
  };

  // =========================================================================
  // Core Utility Functions
  // =========================================================================
  const Utils = {
    $(id) {
      return document.getElementById(id);
    },

    escapeHtml(value) {
      if (value === null || value === undefined) return "";
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    },

    formatNum(num, digits = 2) {
      const n = Number(num);
      if (!Number.isFinite(n)) return (0).toFixed(digits);
      return n.toFixed(digits);
    },

    formatInt(num) {
      const n = Number(num);
      if (!Number.isFinite(n)) return "0";
      return Math.round(n).toLocaleString("th-TH");
    },

    formatThaiDate(dateStr) {
      if (!dateStr) return "-";
      const parts = String(dateStr).slice(0, 10).split("-");
      if (parts.length !== 3) return String(dateStr);
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10) - 1;
      const d = parseInt(parts[2], 10);
      if (!Number.isFinite(y) || m < 0 || m > 11 || !Number.isFinite(d)) {
        return String(dateStr);
      }
      const beYear = y > 2400 ? y : y + 543;
      return `${d} ${THAI_MONTHS_FULL[m]} ${beYear}`;
    },

    formatThaiDateTime(isoStr) {
      if (!isoStr) return "-";
      const dt = new Date(isoStr);
      if (Number.isNaN(dt.getTime())) return String(isoStr);
      const d = dt.getDate();
      const m = THAI_MONTHS_SHORT[dt.getMonth()];
      const y = dt.getFullYear() + 543;
      const hh = String(dt.getHours()).padStart(2, "0");
      const mm = String(dt.getMinutes()).padStart(2, "0");
      return `${d} ${m} ${y} เวลา ${hh}:${mm} น.`;
    },

    // คำนวณปีการศึกษาและปีงบประมาณ พ.ศ. จากวันที่จัดกิจกรรม
    deriveThaiYears(dateStr) {
      const dt = dateStr ? new Date(dateStr) : new Date();
      const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
      const month = validDt.getMonth() + 1; // 1–12
      const beYear = validDt.getFullYear() + 543;
      const academicYear = month >= 6 ? beYear : beYear - 1;
      const fiscalYear = month >= 10 ? beYear + 1 : beYear;
      return { academicYear, fiscalYear };
    },

    // ค่าเฉลี่ยเลขคณิต (Mean)
    calcMean(values) {
      const nums = (values || []).map(Number).filter(Number.isFinite);
      if (!nums.length) return 0;
      const sum = nums.reduce((acc, v) => acc + v, 0);
      return sum / nums.length;
    },

    // ส่วนเบี่ยงเบนมาตรฐานกลุ่มตัวอย่าง (Sample S.D., หาร n - 1)
    calcSD(values) {
      const nums = (values || []).map(Number).filter(Number.isFinite);
      if (nums.length <= 1) return 0;
      const mean = Utils.calcMean(nums);
      const sumSq = nums.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0);
      return Math.sqrt(sumSq / (nums.length - 1));
    },

    // แปลงค่าเฉลี่ย (สเกล 1–5) เป็นร้อยละ (%)
    scoreToPercent(mean) {
      const n = Number(mean);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return (n / 5) * 100;
    },

    // แปลความหมายระดับความพึงพอใจ 5 ระดับ
    interpretScore(mean) {
      const n = Number(mean);
      if (!Number.isFinite(n) || n <= 0) {
        return { label: "-", badgeClass: "bg-slate-100 text-slate-500 border-slate-200" };
      }
      if (n >= 4.51) {
        return { label: "มากที่สุด", badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200" };
      }
      if (n >= 3.51) {
        return { label: "มาก", badgeClass: "bg-violet-50 text-violet-700 border-violet-200" };
      }
      if (n >= 2.51) {
        return { label: "ปานกลาง", badgeClass: "bg-amber-50 text-amber-700 border-amber-200" };
      }
      if (n >= 1.51) {
        return { label: "น้อย", badgeClass: "bg-orange-50 text-orange-700 border-orange-200" };
      }
      return { label: "น้อยที่สุด", badgeClass: "bg-rose-50 text-rose-700 border-rose-200" };
    },

    // คัดกรองข้อความปลายเปิดที่ว่างหรือไม่มีความหมาย
    isMeaningfulFeedback(text) {
      if (text === null || text === undefined) return false;
      const cleaned = String(text).trim().toLowerCase();
      if (!cleaned) return false;
      if (NOISE_FEEDBACK_SET.has(cleaned)) return false;
      // กรองข้อความที่มีแต่สัญลักษณ์ล้วน เช่น "---", "...."
      const stripped = cleaned.replace(/[\s\-_.,/\\!?*+~='"()[\]{}]/g, "");
      if (!stripped) return false;
      return !NOISE_FEEDBACK_SET.has(stripped);
    },

    // สร้างภาพปก SVG โทนม่วง–ชมพูพาสเทลอัตโนมัติกรณีไม่มีโปสเตอร์
    getDefaultPosterSvg(title, organizer) {
      const safeTitle = Utils.escapeHtml((title || "กิจกรรมนักศึกษา").slice(0, 48));
      const safeOrg = Utils.escapeHtml((organizer || "ศูนย์ส่งเสริมและพัฒนานักศึกษา").slice(0, 42));
      const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
          <defs>
            <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stop-color="#ede9fe"/>
              <stop offset="50%" stop-color="#f5d0fe"/>
              <stop offset="100%" stop-color="#fce7f3"/>
            </linearGradient>
          </defs>
          <rect width="800" height="450" fill="url(#g)"/>
          <circle cx="710" cy="80" r="110" fill="#ffffff" fill-opacity="0.35"/>
          <circle cx="95" cy="390" r="130" fill="#c4b5fd" fill-opacity="0.25"/>
          <rect x="52" y="48" width="175" height="34" rx="17" fill="#ffffff" fill-opacity="0.78"/>
          <text x="140" y="70" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="700" fill="#6d28d9">CSPD Smart Eval</text>
          <text x="56" y="220" font-family="sans-serif" font-size="30" font-weight="700" fill="#3b0764">${safeTitle}</text>
          <text x="56" y="264" font-family="sans-serif" font-size="19" fill="#6b21a8" fill-opacity="0.85">${safeOrg}</text>
          <text x="56" y="402" font-family="sans-serif" font-size="14" fill="#7c3aed" fill-opacity="0.75">ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์</text>
        </svg>
      `.trim();
      return "data:image/svg+xml;charset=UTF-8," + encodeURIComponent(svg);
    },

    // อัปเดตสถานะการเชื่อมต่อบนแถบนำทาง
    setConnectionStatus(status, customLabel) {
      const badge = Utils.$("connection-badge");
      if (!badge) return;
      if (status === "connected") {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200";
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span>${Utils.escapeHtml(customLabel || "เชื่อมต่อกับฐานข้อมูลแล้ว")}`;
      } else if (status === "error") {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200";
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span>${Utils.escapeHtml(customLabel || "เชื่อมต่อไม่สำเร็จ")}`;
      } else {
        badge.className = "inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200";
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-400 animate-pulse"></span>${Utils.escapeHtml(customLabel || "กำลังเชื่อมต่อ...")}`;
      }
    },

    // แจ้งเตือนมุมขวาล่าง (Toast)
    showToast(message, type = "info", duration = 3800) {
      const container = Utils.$("toast-container");
      if (!container) return;
      const palette = {
        success: { border: "border-emerald-200", dot: "bg-emerald-500", text: "text-emerald-800" },
        error: { border: "border-rose-200", dot: "bg-rose-500", text: "text-rose-800" },
        warning: { border: "border-amber-200", dot: "bg-amber-500", text: "text-amber-800" },
        info: { border: "border-violet-200", dot: "bg-violet-500", text: "text-violet-800" }
      }[type] || { border: "border-violet-200", dot: "bg-violet-500", text: "text-violet-800" };

      const toast = document.createElement("div");
      toast.className = `toast-item ${palette.border}`;
      toast.innerHTML = `
        <span class="w-2.5 h-2.5 rounded-full ${palette.dot} mt-1.5 shrink-0"></span>
        <div class="flex-1 ${palette.text} leading-snug">${Utils.escapeHtml(message)}</div>
        <button type="button" class="text-slate-400 hover:text-slate-600 text-sm leading-none px-1" aria-label="ปิด">&times;</button>
      `;
      const closeBtn = toast.querySelector("button");
      const removeToast = () => {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      };
      closeBtn.addEventListener("click", removeToast);
      container.appendChild(toast);
      setTimeout(removeToast, duration);
    },

    // หน้าจอ Loading Overlay
    setLoading(show, text = "กำลังดำเนินการ...") {
      const overlay = Utils.$("global-loading");
      const label = Utils.$("global-loading-text");
      if (!overlay) return;
      if (label) label.textContent = text;
      overlay.classList.toggle("hidden", !show);
    },

    // สลับหน้าจอหลักของระบบ (SPA View Router)
    showView(viewName) {
      const views = ["home", "evaluate", "slip", "login", "admin"];
      views.forEach((v) => {
        const el = Utils.$(`view-${v}`);
        if (el) el.classList.toggle("hidden", v !== viewName);
      });
      State.activeView = viewName;
      window.scrollTo({ top: 0, behavior: "smooth" });
    },

    // คัดลอกข้อความลงคลิปบอร์ด
    async copyToClipboard(text, successMsg = "คัดลอกเรียบร้อยแล้ว") {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }
        Utils.showToast(successMsg, "success");
        return true;
      } catch (err) {
        Utils.showToast("ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาคัดลอกด้วยตนเอง", "warning");
        return false;
      }
    },

   // บันทึก Audit Log โดยตรวจจับคอลัมน์จริงของตาราง audit_logs อัตโนมัติ
    async logAudit(action, targetType, targetId = null, details = {}) {
      if (!supabaseClient || !State.user) return;
      try {
        if (!Utils._auditSchema) {
          let cols = null;
          let sampleRow = null;
          const { data: sample } = await supabaseClient.from("audit_logs").select("*").limit(1);
          if (Array.isArray(sample) && sample.length > 0) {
            sampleRow = sample[0];
            cols = new Set(Object.keys(sampleRow));
          } else {
            try {
              const res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/`, {
                headers: {
                  apikey: CONFIG.SUPABASE_PUBLISHABLE_KEY,
                  Authorization: `Bearer ${CONFIG.SUPABASE_PUBLISHABLE_KEY}`,
                  Accept: "application/openapi+json"
                }
              });
              if (res.ok) {
                const spec = await res.json();
                const def = spec && spec.definitions && spec.definitions.audit_logs;
                if (def && def.properties) cols = new Set(Object.keys(def.properties));
              }
            } catch (_) {
              // ignore openapi fallback errors
            }
          }
          Utils._auditSchema = { cols, sampleRow };
        }

        const { cols, sampleRow } = Utils._auditSchema;
        const pickCol = (candidates, fallback) => {
          if (!cols) return fallback;
          return candidates.find((c) => cols.has(c)) || null;
        };

        const actionText = String(action || "UNKNOWN").toUpperCase();
        const actorEmail = State.user.email || (State.profile && State.profile.email) || "";
        const actorName = (State.profile && State.profile.full_name) || actorEmail;
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const rawTargetId = targetId !== null && targetId !== undefined ? String(targetId) : null;

        const payload = {};
        const actorIdCol = pickCol(["user_id", "actor_id", "admin_id", "performed_by", "created_by", "staff_id", "profile_id"], "user_id");
        const actorEmailCol = pickCol(["actor_email", "user_email", "email"], null);
        const actorNameCol = pickCol(["actor_name", "user_name", "performed_by_name"], null);
        const actionCol = pickCol(["action", "event_type", "event"], "action");
        const targetTypeCol = pickCol(["target_type", "entity_type", "resource_type", "table_name", "target_table"], "target_type");
        const targetIdCol = pickCol(["target_id", "entity_id", "resource_id", "record_id"], "target_id");
        const detailCol = pickCol(["details", "detail", "metadata", "meta", "payload", "data", "new_data", "changes", "description", "note"], "details");

        if (actorIdCol) payload[actorIdCol] = State.user.id;
        if (actorEmailCol) payload[actorEmailCol] = actorEmail;
        if (actorNameCol) payload[actorNameCol] = actorName;
        if (actionCol) payload[actionCol] = actionText;
        if (targetTypeCol && targetType) payload[targetTypeCol] = String(targetType);
        if (targetIdCol && rawTargetId) payload[targetIdCol] = rawTargetId;
        if (cols && cols.has("activity_id") && targetType === "activity" && rawTargetId && uuidRegex.test(rawTargetId)) {
          payload.activity_id = rawTargetId;
        }

        const mergedDetails =
          details && typeof details === "object" && !Array.isArray(details)
            ? { ...details }
            : details
            ? { info: details }
            : {};
        if (!actorEmailCol && actorEmail && !mergedDetails.actor_email) {
          mergedDetails.actor_email = actorEmail;
        }
        if (cols && cols.has("target_name") && mergedDetails.title) {
          payload.target_name = String(mergedDetails.title);
        }

        if (detailCol) {
          const expectsString =
            (sampleRow && typeof sampleRow[detailCol] === "string") ||
            detailCol === "description" ||
            detailCol === "note";
          payload[detailCol] = expectsString ? JSON.stringify(mergedDetails) : mergedDetails;
        }

        let currentPayload = { ...payload };
        for (let attempt = 0; attempt < 6; attempt++) {
          const { error } = await supabaseClient.from("audit_logs").insert(currentPayload);
          if (!error) return;

          const msg = String(error.message || "");
          const colMatch = msg.match(/Could not find the '([^']+)' column/i);
          if (colMatch && colMatch[1] in currentPayload) {
            delete currentPayload[colMatch[1]];
            continue;
          }
          if (
            (error.code === "22P02" || msg.toLowerCase().includes("invalid input syntax for type uuid")) &&
            targetIdCol &&
            targetIdCol in currentPayload &&
            !uuidRegex.test(String(currentPayload[targetIdCol]))
          ) {
            delete currentPayload[targetIdCol];
            continue;
          }

          console.warn("Audit log insert failed:", error.message || error);
          return;
        }
      } catch (err) {
        console.warn("Audit log skipped:", err && err.message ? err.message : err);
      }
    },

    // สร้าง URL ตรงสำหรับทำแบบประเมิน
    buildEvalUrl(activityId) {
      const base = `${window.location.origin}${window.location.pathname}`;
      return `${base}?id=${encodeURIComponent(activityId)}`;
    },

    // ตรวจสอบสิทธิ์จัดการกิจกรรม (Super Admin, เจ้าของกิจกรรม หรือ ผู้ดูแลร่วม)
    canManageActivity(activity) {
      if (!State.profile || !State.user || !activity) return false;
      if (State.profile.role === "super_admin") return true;
      if (activity.created_by === State.user.id) return true;
      const coAdmins = Array.isArray(activity.co_admin_ids) ? activity.co_admin_ids : [];
      return coAdmins.includes(State.user.id);
    },

    // สร้างรหัสอ้างอิงสลิปสำรองกรณี Demo Mode
    generateDemoSlipCode() {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let out = "CSPD-";
      for (let i = 0; i < 6; i++) {
        out += chars[Math.floor(Math.random() * chars.length)];
      }
      return out;
    }
  };

  // เปิดใช้งาน Namespace กลางให้ไฟล์ JS อื่นๆ เรียกใช้ร่วมกัน
  global.CSPD = {
    CONFIG,
    FACULTIES,
    YEAR_LEVELS,
    GENDERS,
    PARTICIPANT_ROLES,
    RATING_LABELS,
    DEFAULT_QUESTIONS,
    THAI_MONTHS_FULL,
    THAI_MONTHS_SHORT,
    sb: supabaseClient,
    State,
    Utils
  };
})(window);
