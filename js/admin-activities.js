/* ==========================================================================
   CSPD Smart Eval — Admin Auth, Activity Management, Poster Compression,
   Template & Safe Edit, Pastel QR Generator, Staff Accounts & Audit Log
   ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์
   ========================================================================== */

(function (global) {
  "use strict";

  const { CONFIG, DEFAULT_QUESTIONS, sb, State, Utils } = global.CSPD;
  const {
    $,
    escapeHtml,
    formatInt,
    formatThaiDate,
    formatThaiDateTime,
    deriveThaiYears,
    getDefaultPosterSvg,
    canManageActivity
  } = Utils;

  let isInitialized = false;
  let questionsTableName = "questions";
  let currentQrActivity = null;
  let auditLogsCache = [];
  let posterRemovedFlag = false;

  // =========================================================================
  // Internal Helpers
  // =========================================================================
  function getActCode(act) {
    return (act && (act.activity_code || act.code)) || "";
  }

  function getActOrganizer(act) {
    return (act && (act.organizer || act.organizer_unit || act.organization)) || "-";
  }

  function getActLocation(act) {
    return (act && (act.location || act.venue)) || "-";
  }

  function getActDate(act) {
    return (act && (act.event_date || act.activity_date)) || "";
  }

  function isActOpen(act) {
    if (!act) return false;
    if (typeof act.is_open === "boolean") return act.is_open;
    if (typeof act.status === "string") return act.status.toLowerCase() === "open";
    return true;
  }

  function extractResponseCount(act) {
    if (!act) return 0;
    if (typeof act._responseCount === "number") return act._responseCount;
    if (Array.isArray(act.responses) && act.responses.length > 0 && typeof act.responses[0].count === "number") {
      return act.responses[0].count;
    }
    if (typeof act.response_count === "number") return act.response_count;
    return 0;
  }

  function generateActivityCode() {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `ACT-${num}`;
  }

  function cloneDefaultQuestions() {
    return DEFAULT_QUESTIONS.map((q, idx) => ({
      id: `tmp-${Date.now()}-${idx}`,
      _isNew: true,
      question_type: q.question_type,
      category: q.category || "",
      question_text: q.question_text,
      is_overall: Boolean(q.is_overall),
      is_required: Boolean(q.is_required),
      min_length: Number(q.min_length || 0),
      sort_order: idx + 1,
      is_active: true
    }));
  }

  // บีบอัดภาพโปสเตอร์ฝั่ง Client ให้ขนาดไม่เกิน 150 KB (รองรับ WebP และ JPEG)
  async function compressPosterImage(file) {
    const imgUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("ไม่สามารถอ่านไฟล์รูปภาพได้"));
        el.src = imgUrl;
      });

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      const toBlobAsync = (mime, quality) =>
        new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), mime, quality));

      let maxW = 1280;
      let bestBlob = null;
      let bestExt = "webp";

      for (let scaleStep = 0; scaleStep < 4; scaleStep++) {
        const ratio = Math.min(1, maxW / img.width);
        canvas.width = Math.max(320, Math.round(img.width * ratio));
        canvas.height = Math.max(180, Math.round(img.height * ratio));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        for (const mime of ["image/webp", "image/jpeg"]) {
          for (let q = 0.84; q >= 0.36; q -= 0.12) {
            const blob = await toBlobAsync(mime, q);
            if (!blob) continue;
            // บางเบราว์เซอร์ไม่รองรับ WebP จะคืน PNG แทน ให้ข้ามไปใช้ JPEG
            if (mime === "image/webp" && blob.type !== "image/webp") break;

            if (!bestBlob || blob.size < bestBlob.size) {
              bestBlob = blob;
              bestExt = blob.type === "image/webp" ? "webp" : "jpg";
            }
            if (blob.size <= CONFIG.MAX_POSTER_BYTES) {
              return { blob, ext: blob.type === "image/webp" ? "webp" : "jpg" };
            }
          }
        }
        maxW = Math.round(maxW * 0.78);
      }

      if (!bestBlob) throw new Error("บีบอัดรูปภาพไม่สำเร็จ");
      return { blob: bestBlob, ext: bestExt };
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  // ตัดบรรทัดข้อความภาษาไทยบน Canvas (รองรับ Intl.Segmenter)
  function wrapThaiText(ctx, text, maxWidth, maxLines = 3) {
    const raw = String(text || "").trim();
    if (!raw) return [""];

    let tokens = [];
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const segmenter = new Intl.Segmenter("th", { granularity: "word" });
      for (const seg of segmenter.segment(raw)) {
        tokens.push(seg.segment);
      }
    } else {
      tokens = Array.from(raw);
    }

    const lines = [];
    let current = "";

    for (const token of tokens) {
      const test = current + token;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current.trim()) lines.push(current.trim());
        current = token.trimStart();
        if (lines.length >= maxLines) break;
      }
    }
    if (current.trim() && lines.length < maxLines) {
      lines.push(current.trim());
    }

    if (lines.length === maxLines && tokens.join("").length > lines.join("").length + 2) {
      let last = lines[maxLines - 1];
      while (last.length > 3 && ctx.measureText(last + "...").width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = last + "...";
    }
    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // =========================================================================
  // AdminActivities Module
  // =========================================================================
  const AdminActivities = {
    init() {
      if (isInitialized) return;
      isInitialized = true;

      // ปุ่มล็อกอิน / กลับหน้าแรกบน Navbar
      const navAdminBtn = $("btn-nav-admin");
      if (navAdminBtn) {
        navAdminBtn.addEventListener("click", () => AdminActivities.openAdminEntry());
      }

      const navHomeBtn = $("btn-nav-home");
      if (navHomeBtn) {
        navHomeBtn.addEventListener("click", () => {
          if (global.CSPD.PublicApp) global.CSPD.PublicApp.goHome(true);
        });
      }

      // ฟอร์มล็อกอิน
      const loginForm = $("login-form");
      if (loginForm) {
        loginForm.addEventListener("submit", (e) => {
          e.preventDefault();
          AdminActivities.handleLogin();
        });
      }

      const forgotBtn = $("btn-forgot-password");
      if (forgotBtn) {
        forgotBtn.addEventListener("click", () => AdminActivities.handleForgotPassword());
      }

      const loginBackBtn = $("btn-login-back-home");
      if (loginBackBtn) {
        loginBackBtn.addEventListener("click", () => {
          if (global.CSPD.PublicApp) global.CSPD.PublicApp.goHome(true);
        });
      }

      const logoutBtn = $("btn-admin-logout");
      if (logoutBtn) {
        logoutBtn.addEventListener("click", () => AdminActivities.handleLogout());
      }

      // ปุ่มสลับแท็บในหน้า Admin
      document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tab = btn.getAttribute("data-admin-tab");
          AdminActivities.switchTab(tab);
        });
      });

      // ตัวกรองและปุ่มในแท็บจัดการกิจกรรม
      ["admin-filter-year", "admin-filter-status"].forEach((id) => {
        const el = $(id);
        if (el) el.addEventListener("change", () => AdminActivities.renderActivitiesList());
      });

      const searchEl = $("admin-filter-search");
      if (searchEl) {
        searchEl.addEventListener("input", () => AdminActivities.renderActivitiesList());
      }

      const newActBtn = $("btn-new-activity");
      if (newActBtn) {
        newActBtn.addEventListener("click", () => AdminActivities.openEditor(null));
      }

      const refreshActBtn = $("btn-refresh-admin-activities");
      if (refreshActBtn) {
        refreshActBtn.addEventListener("click", () => AdminActivities.loadAdminActivities(true));
      }

      // Modal แก้ไข/สร้างกิจกรรม
      const closeEditorBtn = $("btn-close-editor");
      const cancelEditorBtn = $("btn-cancel-editor");
      if (closeEditorBtn) closeEditorBtn.addEventListener("click", () => AdminActivities.closeEditor());
      if (cancelEditorBtn) cancelEditorBtn.addEventListener("click", () => AdminActivities.closeEditor());

      const editorForm = $("activity-editor-form");
      if (editorForm) {
        editorForm.addEventListener("submit", (e) => {
          e.preventDefault();
          AdminActivities.handleSaveActivity();
        });
      }

      const editDateEl = $("edit-date");
      if (editDateEl) {
        editDateEl.addEventListener("change", () => {
          const { academicYear, fiscalYear } = deriveThaiYears(editDateEl.value);
          const ayEl = $("edit-academic-year");
          const fyEl = $("edit-fiscal-year");
          if (ayEl) ayEl.value = academicYear;
          if (fyEl) fyEl.value = fiscalYear;
        });
      }

      const posterFileEl = $("edit-poster-file");
      if (posterFileEl) {
        posterFileEl.addEventListener("change", (e) => AdminActivities.handlePosterSelect(e));
      }

      const removePosterBtn = $("btn-remove-poster");
      if (removePosterBtn) {
        removePosterBtn.addEventListener("click", () => AdminActivities.clearPosterSelection());
      }

      const tplBtn = $("btn-apply-template");
      if (tplBtn) {
        tplBtn.addEventListener("click", () => AdminActivities.applyDefaultTemplate());
      }

      const addRatingBtn = $("btn-add-rating-q");
      if (addRatingBtn) {
        addRatingBtn.addEventListener("click", () => AdminActivities.addQuestion("rating"));
      }

      const addOpenBtn = $("btn-add-open-q");
      if (addOpenBtn) {
        addOpenBtn.addEventListener("click", () => AdminActivities.addQuestion("open_text"));
      }

      // Modal QR Code
      const closeQrBtn = $("btn-close-qr");
      if (closeQrBtn) closeQrBtn.addEventListener("click", () => AdminActivities.closeQrModal());

      const copyQrBtn = $("btn-copy-qr-link");
      if (copyQrBtn) {
        copyQrBtn.addEventListener("click", () => {
          const linkInput = $("qr-direct-link-input");
          if (linkInput && linkInput.value) {
            Utils.copyToClipboard(linkInput.value, "คัดลอกลิงก์แบบประเมินเรียบร้อยแล้ว");
          }
        });
      }

      const openQrBtn = $("btn-open-qr-link");
      if (openQrBtn) {
        openQrBtn.addEventListener("click", () => {
          if (currentQrActivity && global.CSPD.PublicApp) {
            const actId = currentQrActivity.id;
            AdminActivities.closeQrModal();
            global.CSPD.PublicApp.openActivity(actId, true);
          }
        });
      }

      const downloadQrBtn = $("btn-download-qr-png");
      if (downloadQrBtn) {
        downloadQrBtn.addEventListener("click", () => AdminActivities.downloadQrPoster());
      }

      // แท็บจัดการผู้ใช้และ Audit Log
      const refreshUsersBtn = $("btn-refresh-users");
      if (refreshUsersBtn) {
        refreshUsersBtn.addEventListener("click", () => AdminActivities.loadStaffAccounts(true));
      }

      const refreshAuditBtn = $("btn-refresh-audit");
      if (refreshAuditBtn) {
        refreshAuditBtn.addEventListener("click", () => AdminActivities.loadAuditLogs(true));
      }

      const auditSearchEl = $("audit-filter-search");
      if (auditSearchEl) {
        auditSearchEl.addEventListener("input", () => AdminActivities.renderAuditLogs());
      }
    },

    // =======================================================================
    // Authentication & Session
    // =======================================================================
    async checkExistingSession() {
      if (!sb) return false;
      try {
        const { data, error } = await sb.auth.getSession();
        if (error || !data || !data.session || !data.session.user) {
          State.user = null;
          State.profile = null;
          AdminActivities.updateNavState();
          return false;
        }
        const ok = await AdminActivities.loadUserProfile(data.session.user);
        AdminActivities.updateNavState();
        return ok;
      } catch (err) {
        console.warn("Session check error:", err);
        return false;
      }
    },

    async loadUserProfile(user) {
      if (!sb || !user) return false;
      const { data: profile, error } = await sb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();

      if (error) {
        console.error("Load profile error:", error);
        throw new Error(`ไม่สามารถตรวจสอบสิทธิ์เจ้าหน้าที่ได้: ${error.message}`);
      }

      if (!profile) {
        throw new Error(
          "พบบัญชีผู้ใช้แต่ยังไม่มีข้อมูลสิทธิ์ในตาราง profiles กรุณารันสคริปต์กำหนดสิทธิ์ผู้ดูแลระบบใน Supabase"
        );
      }

      if (profile.is_active === false) {
        await sb.auth.signOut();
        throw new Error("บัญชีเจ้าหน้าที่นี้ถูกปิดการใช้งานชั่วคราว กรุณาติดต่อ Super Admin");
      }

      State.user = user;
      State.profile = profile;
      return true;
    },

    updateNavState() {
      const navAdminBtn = $("btn-nav-admin");
      if (navAdminBtn) {
        if (State.user && State.profile) {
          const shortName = State.profile.full_name || State.user.email;
          navAdminBtn.innerHTML = `<span>⚡</span><span class="max-w-[130px] truncate">${escapeHtml(shortName)}</span>`;
        } else {
          navAdminBtn.innerHTML = `<span>☰</span><span>แผงควบคุม Admin</span>`;
        }
      }

      const nameEl = $("admin-user-name");
      const emailEl = $("admin-user-email");
      const roleEl = $("admin-user-role-badge");
      if (State.profile && State.user) {
        if (nameEl) nameEl.textContent = State.profile.full_name || "เจ้าหน้าที่ CSPD";
        if (emailEl) emailEl.textContent = State.user.email || State.profile.email || "";
        if (roleEl) {
          const isSuper = State.profile.role === "super_admin";
          roleEl.textContent = isSuper ? "Super Admin" : "Staff";
          roleEl.className = isSuper
            ? "px-2.5 py-0.5 rounded-full text-xs font-bold bg-pink-100 text-pink-700 border border-pink-200"
            : "px-2.5 py-0.5 rounded-full text-xs font-bold bg-violet-100 text-violet-700 border border-violet-200";
        }
      }

      const isSuper = Boolean(State.profile && State.profile.role === "super_admin");
      document.querySelectorAll("[data-super-only='true']").forEach((el) => {
        el.classList.toggle("hidden", !isSuper);
      });
    },

    async openAdminEntry() {
      if (State.user && State.profile) {
        Utils.showView("admin");
        AdminActivities.updateNavState();
        AdminActivities.switchTab(State.activeAdminTab || "activities");
        return;
      }

      // ลองตรวจ Session อีกรอบก่อนเปิดหน้า Login
      const restored = await AdminActivities.checkExistingSession();
      if (restored) {
        Utils.showView("admin");
        AdminActivities.switchTab("activities");
        return;
      }

      const errBox = $("login-error-box");
      if (errBox) errBox.classList.add("hidden");
      Utils.showView("login");
    },

    showLoginError(message) {
      const errBox = $("login-error-box");
      if (errBox) {
        errBox.textContent = message;
        errBox.classList.remove("hidden");
      }
      Utils.showToast(message, "error", 5000);
    },

    async handleLogin() {
      const emailEl = $("login-email");
      const passEl = $("login-password");
      const submitBtn = $("btn-login-submit");
      const errBox = $("login-error-box");

      if (errBox) errBox.classList.add("hidden");

      const email = emailEl ? emailEl.value.trim() : "";
      const password = passEl ? passEl.value : "";

      if (!email || !password) {
        AdminActivities.showLoginError("กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน");
        return;
      }

      if (!sb) {
        AdminActivities.showLoginError("ไม่พบการเชื่อมต่อ Supabase");
        return;
      }

      const origText = submitBtn ? submitBtn.textContent : "";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "กำลังตรวจสอบสิทธิ์...";
      }

      try {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          let friendly = error.message;
          if (error.message.toLowerCase().includes("invalid login credentials")) {
            friendly = `อีเมลหรือรหัสผ่านไม่ถูกต้อง (${error.message})`;
          } else if (error.message.toLowerCase().includes("email not confirmed")) {
            friendly = `อีเมลนี้ยังไม่ได้รับการยืนยันใน Supabase Auth (${error.message})`;
          }
          throw new Error(friendly);
        }

        await AdminActivities.loadUserProfile(data.user);
        AdminActivities.updateNavState();
        Utils.logAudit("login", "auth", data.user.id, { email: data.user.email });
        Utils.showToast(`ยินดีต้อนรับคุณ ${State.profile.full_name || data.user.email}`, "success");

        if (passEl) passEl.value = "";
        Utils.showView("admin");
        await AdminActivities.loadStaffAccounts(false);
        AdminActivities.switchTab("activities");
      } catch (err) {
        console.error("Login error:", err);
        AdminActivities.showLoginError(err.message || "เข้าสู่ระบบไม่สำเร็จ");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = origText;
        }
      }
    },

    async handleForgotPassword() {
      const emailEl = $("login-email");
      const email = emailEl ? emailEl.value.trim() : "";
      if (!email) {
        AdminActivities.showLoginError("กรุณากรอกอีเมลเจ้าหน้าที่ในช่องอีเมลก่อนกดลืมรหัสผ่าน");
        if (emailEl) emailEl.focus();
        return;
      }
      if (!sb) return;

      try {
        Utils.setLoading(true, "กำลังส่งลิงก์รีเซ็ตรหัสผ่าน...");
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
        if (error) throw error;
        Utils.showToast(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปยัง ${email} เรียบร้อยแล้ว`, "success", 5500);
      } catch (err) {
        AdminActivities.showLoginError(`ส่งอีเมลรีเซ็ตรหัสผ่านไม่สำเร็จ: ${err.message || err}`);
      } finally {
        Utils.setLoading(false);
      }
    },

    async handleLogout() {
      try {
        if (State.user) {
          await Utils.logAudit("logout", "auth", State.user.id, { email: State.user.email });
        }
        if (sb) await sb.auth.signOut();
      } catch (err) {
        console.warn("Logout error:", err);
      } finally {
        State.user = null;
        State.profile = null;
        State.adminActivities = [];
        AdminActivities.updateNavState();
        Utils.showToast("ออกจากระบบเรียบร้อยแล้ว", "info");
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.goHome(true);
      }
    },

    // =======================================================================
    // Admin Tabs Router
    // =======================================================================
    switchTab(tabName) {
      const isSuper = Boolean(State.profile && State.profile.role === "super_admin");
      const safeTab = (tabName === "users" || tabName === "audit") && !isSuper ? "activities" : tabName;
      State.activeAdminTab = safeTab;

      document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.getAttribute("data-admin-tab") === safeTab);
      });

      ["activities", "report", "annual", "users", "audit"].forEach((t) => {
        const panel = $(`admin-panel-${t}`);
        if (panel) panel.classList.toggle("hidden", t !== safeTab);
      });

      if (safeTab === "activities") {
        AdminActivities.loadAdminActivities(false);
      } else if (safeTab === "report") {
        if (global.CSPD.AdminReport) global.CSPD.AdminReport.openTab();
      } else if (safeTab === "annual") {
        if (global.CSPD.AdminAnnual) global.CSPD.AdminAnnual.openTab();
      } else if (safeTab === "users") {
        AdminActivities.loadStaffAccounts(false);
      } else if (safeTab === "audit") {
        AdminActivities.loadAuditLogs(false);
      }
    },

    // =======================================================================
    // Tab 1: Activity Management
    // =======================================================================
    async loadAdminActivities(showToastOnDone = false) {
      if (!sb) return;
      const listEl = $("admin-activities-list");
      if (listEl && !State.adminActivities.length) {
        listEl.innerHTML = `
          <div class="clean-card p-8 text-center text-slate-500">
            กำลังโหลดรายการกิจกรรมทั้งหมด...
          </div>
        `;
      }

      try {
        let rows = [];
        const resWithCount = await sb
          .from("activities")
          .select("*, responses(count)")
          .order("event_date", { ascending: false });

        if (!resWithCount.error && Array.isArray(resWithCount.data)) {
          rows = resWithCount.data.map((r) => ({
            ...r,
            _responseCount: extractResponseCount(r)
          }));
        } else {
          const fallbackRes = await sb
            .from("activities")
            .select("*")
            .order("event_date", { ascending: false });
          if (fallbackRes.error) throw fallbackRes.error;
          rows = (fallbackRes.data || []).map((r) => ({
            ...r,
            _responseCount: extractResponseCount(r)
          }));
        }

        State.adminActivities = rows;
        AdminActivities.populateYearFilter();
        AdminActivities.renderActivitiesList();

        if (!State.staffList.length) {
          AdminActivities.loadStaffAccounts(false);
        }

        if (showToastOnDone) {
          Utils.showToast("รีเฟรชรายการกิจกรรมเรียบร้อยแล้ว", "success");
        }
      } catch (err) {
        console.error("Load admin activities error:", err);
        Utils.showToast(`โหลดรายการกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
      }
    },

    populateYearFilter() {
      const sel = $("admin-filter-year");
      if (!sel) return;
      const currentVal = sel.value;
      const years = Array.from(
        new Set(State.adminActivities.map((a) => a.academic_year).filter(Boolean))
      ).sort((a, b) => Number(b) - Number(a));

      sel.innerHTML =
        `<option value="all">ทุกปีการศึกษา</option>` +
        years.map((y) => `<option value="${escapeHtml(y)}">ปีการศึกษา ${escapeHtml(y)}</option>`).join("");

      if (currentVal && (currentVal === "all" || years.map(String).includes(currentVal))) {
        sel.value = currentVal;
      }
    },

    renderActivitiesList() {
      const listEl = $("admin-activities-list");
      const emptyEl = $("admin-activities-empty");
      if (!listEl) return;

      const yearVal = $("admin-filter-year") ? $("admin-filter-year").value : "all";
      const statusVal = $("admin-filter-status") ? $("admin-filter-status").value : "all";
      const keyword = ($("admin-filter-search") ? $("admin-filter-search").value : "").trim().toLowerCase();

      const filtered = State.adminActivities.filter((act) => {
        if (yearVal !== "all" && String(act.academic_year || "") !== yearVal) return false;
        const open = isActOpen(act);
        if (statusVal === "open" && !open) return false;
        if (statusVal === "closed" && open) return false;
        if (keyword) {
          const hay = [act.title, getActCode(act), getActOrganizer(act), getActLocation(act)]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(keyword)) return false;
        }
        return true;
      });

      // อัปเดต 3 KPI Cards
      const kpiTotal = $("admin-kpi-total");
      const kpiOpen = $("admin-kpi-open");
      const kpiResp = $("admin-kpi-responses");
      if (kpiTotal) kpiTotal.textContent = formatInt(filtered.length);
      if (kpiOpen) kpiOpen.textContent = formatInt(filtered.filter(isActOpen).length);
      if (kpiResp) {
        const sumResp = filtered.reduce((acc, a) => acc + extractResponseCount(a), 0);
        kpiResp.textContent = formatInt(sumResp);
      }

      if (!filtered.length) {
        listEl.innerHTML = "";
        if (emptyEl) emptyEl.classList.remove("hidden");
        return;
      }
      if (emptyEl) emptyEl.classList.add("hidden");

      listEl.innerHTML = filtered
        .map((act) => {
          const open = isActOpen(act);
          const code = getActCode(act);
          const organizer = getActOrganizer(act);
          const location = getActLocation(act);
          const dateText = formatThaiDate(getActDate(act));
          const respCount = extractResponseCount(act);
          const target = Number(act.target_count || 0);
          const rateText = target > 0 ? ` (${((respCount / target) * 100).toFixed(1)}%)` : "";
          const manageable = canManageActivity(act);
          const fallbackSvg = getDefaultPosterSvg(act.title, organizer);
          const posterSrc = act.poster_url || fallbackSvg;

          return `
            <div class="clean-card p-4 sm:p-5 flex flex-col lg:flex-row gap-4 items-stretch lg:items-center">
              <div class="w-full lg:w-52 shrink-0 rounded-xl overflow-hidden poster-16-9 border border-violet-100">
                <img
                  src="${escapeHtml(posterSrc)}"
                  alt="${escapeHtml(act.title)}"
                  loading="lazy"
                  onerror="this.onerror=null;this.src='${fallbackSvg}';"
                />
              </div>

              <div class="flex-1 min-w-0 space-y-1.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                    open
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-slate-100 text-slate-600 border border-slate-200"
                  }">
                    ${open ? "● เปิดรับประเมิน" : "○ ปิดรับประเมิน"}
                  </span>
                  ${
                    code
                      ? `<span class="px-2.5 py-0.5 rounded-full text-xs font-medium bg-violet-50 text-violet-700 border border-violet-200">${escapeHtml(code)}</span>`
                      : ""
                  }
                  ${
                    act.academic_year
                      ? `<span class="text-xs text-slate-500">ปีการศึกษา ${escapeHtml(act.academic_year)}</span>`
                      : ""
                  }
                </div>

                <h3 class="text-base sm:text-lg font-bold text-slate-800 leading-snug">
                  ${escapeHtml(act.title)}
                </h3>

                <div class="text-xs sm:text-sm text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                  <span>🏛️ ${escapeHtml(organizer)}</span>
                  <span>📅 ${escapeHtml(dateText)}</span>
                  <span>📍 ${escapeHtml(location)}</span>
                </div>

                <div class="pt-1 flex flex-wrap items-center gap-3 text-xs">
                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-pink-50 text-pink-700 font-semibold border border-pink-100">
                    👥 ผู้ตอบ ${formatInt(respCount)} คน${target > 0 ? ` / เป้า ${formatInt(target)} คน${rateText}` : ""}
                  </span>
                  ${
                    !manageable
                      ? `<span class="text-slate-400">ดูรายงานได้อย่างเดียว (ไม่ใช่เจ้าของ/ผู้ดูแลร่วม)</span>`
                      : ""
                  }
                </div>
              </div>

              <div class="flex flex-wrap lg:flex-col gap-2 shrink-0 lg:w-44">
                <button
                  type="button"
                  data-act-action="report"
                  data-act-id="${escapeHtml(act.id)}"
                  class="btn-primary px-3 py-2 text-xs sm:text-sm flex-1 lg:flex-none text-center"
                >
                  📊 ดูรายงานผล
                </button>
                <button
                  type="button"
                  data-act-action="qr"
                  data-act-id="${escapeHtml(act.id)}"
                  class="btn-soft px-3 py-2 text-xs sm:text-sm flex-1 lg:flex-none text-center"
                >
                  📱 QR &amp; ลิงก์
                </button>
                ${
                  manageable
                    ? `
                      <div class="grid grid-cols-2 gap-1.5 w-full">
                        <button
                          type="button"
                          data-act-action="toggle"
                          data-act-id="${escapeHtml(act.id)}"
                          class="btn-outline px-2 py-1.5 text-xs text-center"
                          title="เปิด/ปิดรับแบบประเมิน"
                        >
                          ${open ? "🔒 ปิดรับ" : "🔓 เปิดรับ"}
                        </button>
                        <button
                          type="button"
                          data-act-action="edit"
                          data-act-id="${escapeHtml(act.id)}"
                          class="btn-outline px-2 py-1.5 text-xs text-center"
                        >
                          ✏️ แก้ไข
                        </button>
                        <button
                          type="button"
                          data-act-action="duplicate"
                          data-act-id="${escapeHtml(act.id)}"
                          class="btn-outline px-2 py-1.5 text-xs text-center"
                        >
                          📋 คัดลอก
                        </button>
                        <button
                          type="button"
                          data-act-action="delete"
                          data-act-id="${escapeHtml(act.id)}"
                          class="px-2 py-1.5 text-xs text-center rounded-xl border border-rose-200 text-rose-600 bg-rose-50/50 hover:bg-rose-100 font-medium transition-colors"
                        >
                          🗑️ ลบ
                        </button>
                      </div>
                    `
                    : ""
                }
              </div>
            </div>
          `;
        })
        .join("");

      listEl.querySelectorAll("[data-act-action]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const action = btn.getAttribute("data-act-action");
          const actId = btn.getAttribute("data-act-id");
          const act = State.adminActivities.find((a) => String(a.id) === String(actId));
          if (!act) return;

          if (action === "report") {
            AdminActivities.switchTab("report");
            if (global.CSPD.AdminReport) {
              global.CSPD.AdminReport.selectAndLoadActivity(act.id);
            }
          } else if (action === "qr") {
            AdminActivities.openQrModal(act);
          } else if (action === "toggle") {
            AdminActivities.toggleActivityOpen(act);
          } else if (action === "edit") {
            AdminActivities.openEditor(act);
          } else if (action === "duplicate") {
            AdminActivities.duplicateActivity(act);
          } else if (action === "delete") {
            AdminActivities.deleteActivity(act);
          }
        });
      });
    },

    async toggleActivityOpen(act) {
      if (!sb || !canManageActivity(act)) return;
      const nextOpen = !isActOpen(act);
      try {
        Utils.setLoading(true, nextOpen ? "กำลังเปิดรับแบบประเมิน..." : "กำลังปิดรับแบบประเมิน...");
        const { error } = await sb.from("activities").update({ is_open: nextOpen }).eq("id", act.id);
        if (error) throw error;

        act.is_open = nextOpen;
        await Utils.logAudit(nextOpen ? "open_activity" : "close_activity", "activity", act.id, {
          title: act.title
        });
        Utils.showToast(
          nextOpen ? `เปิดรับประเมิน "${act.title}" แล้ว` : `ปิดรับประเมิน "${act.title}" แล้ว`,
          "success"
        );
        AdminActivities.renderActivitiesList();
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.loadPublicActivities(false);
      } catch (err) {
        Utils.showToast(`เปลี่ยนสถานะไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    async deleteActivity(act) {
      if (!sb || !canManageActivity(act)) return;
      const respCount = extractResponseCount(act);
      const warnMsg =
        respCount > 0
          ? `⚠️ กิจกรรม "${act.title}" มีผู้ตอบแบบประเมินแล้ว ${respCount} คน!\nหากลบ กิจกรรมและผลประเมินทั้งหมดจะหายไปถาวร ยืนยันการลบหรือไม่?`
          : `ยืนยันการลบกิจกรรม "${act.title}" ออกจากระบบอย่างถาวรหรือไม่?`;

      if (!window.confirm(warnMsg)) return;

      try {
        Utils.setLoading(true, "กำลังลบกิจกรรม...");
        const { error } = await sb.from("activities").delete().eq("id", act.id);
        if (error) throw error;

        await Utils.logAudit("delete_activity", "activity", act.id, {
          title: act.title,
          had_responses: respCount
        });
        Utils.showToast("ลบกิจกรรมเรียบร้อยแล้ว", "success");
        await AdminActivities.loadAdminActivities(false);
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.loadPublicActivities(false);
      } catch (err) {
        Utils.showToast(`ลบกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    async duplicateActivity(act) {
      if (!sb || !canManageActivity(act)) return;
      if (!window.confirm(`ต้องการคัดลอกกิจกรรม "${act.title}" พร้อมชุดคำถามเป็นรายการใหม่ใช่หรือไม่?`)) return;

      try {
        Utils.setLoading(true, "กำลังคัดลอกกิจกรรมและคำถาม...");
        const questions = await AdminActivities.fetchQuestionsForActivity(act.id);

        const newPayload = {
          title: `${act.title} (สำเนา)`,
          activity_code: generateActivityCode(),
          organizer: getActOrganizer(act),
          event_date: getActDate(act) || new Date().toISOString().slice(0, 10),
          location: getActLocation(act),
          academic_year: act.academic_year || deriveThaiYears().academicYear,
          fiscal_year: act.fiscal_year || deriveThaiYears().fiscalYear,
          target_count: Number(act.target_count || 0),
          is_open: false,
          poster_url: act.poster_url || null,
          collect_student_id: act.collect_student_id !== false,
          collect_faculty: act.collect_faculty !== false,
          collect_year_level: Boolean(act.collect_year_level),
          collect_gender: Boolean(act.collect_gender),
          collect_role: Boolean(act.collect_role),
          co_admin_ids: Array.isArray(act.co_admin_ids) ? act.co_admin_ids : [],
          created_by: State.user ? State.user.id : null
        };

        const { data: inserted, error: insErr } = await sb
          .from("activities")
          .insert(newPayload)
          .select("*")
          .single();
        if (insErr) throw insErr;

        if (questions.length > 0) {
          const qRows = questions
            .filter((q) => q.is_active !== false)
            .map((q, idx) => ({
              activity_id: inserted.id,
              question_type: q.question_type,
              category: q.category || null,
              question_text: q.question_text,
              is_overall: Boolean(q.is_overall),
              is_required: Boolean(q.is_required),
              min_length: Number(q.min_length || 0),
              sort_order: idx + 1,
              is_active: true
            }));
          if (qRows.length > 0) {
            const { error: qErr } = await sb.from(questionsTableName).insert(qRows);
            if (qErr) throw qErr;
          }
        }

        await Utils.logAudit("duplicate_activity", "activity", inserted.id, {
          source_id: act.id,
          title: inserted.title
        });
        Utils.showToast("คัดลอกกิจกรรมเรียบร้อยแล้ว (ตั้งสถานะปิดรับไว้ชั่วคราว)", "success");
        await AdminActivities.loadAdminActivities(false);
      } catch (err) {
        console.error("Duplicate error:", err);
        Utils.showToast(`คัดลอกกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    async fetchQuestionsForActivity(activityId) {
      let res = await sb
        .from(questionsTableName)
        .select("*")
        .eq("activity_id", activityId)
        .order("sort_order", { ascending: true });

      if (res.error && questionsTableName === "questions") {
        const alt = await sb
          .from("activity_questions")
          .select("*")
          .eq("activity_id", activityId)
          .order("sort_order", { ascending: true });
        if (!alt.error) {
          questionsTableName = "activity_questions";
          res = alt;
        }
      }

      if (res.error) throw res.error;
      return (res.data || []).map((q, idx) => ({
        id: q.id,
        _isNew: false,
        question_type: q.question_type || "rating",
        category: q.category || "",
        question_text: q.question_text || "",
        is_overall: Boolean(q.is_overall),
        is_required: typeof q.is_required === "boolean" ? q.is_required : q.question_type !== "open_text",
        min_length: Number(q.min_length || 0),
        sort_order: Number(q.sort_order ?? idx + 1),
        is_active: q.is_active !== false
      }));
    },

    // =======================================================================
    // Activity Editor Modal (Create / Edit + Safe Edit + Poster < 150 KB)
    // =======================================================================
    async openEditor(act) {
      const modal = $("modal-activity-editor");
      if (!modal) return;

      State.editingActivityId = act ? act.id : null;
      State.editingPosterFile = null;
      posterRemovedFlag = false;

      const today = new Date().toISOString().slice(0, 10);
      const { academicYear, fiscalYear } = deriveThaiYears(act ? getActDate(act) : today);

      const modalTitle = $("editor-modal-title");
      if (modalTitle) {
        modalTitle.textContent = act ? "แก้ไขกิจกรรมและชุดคำถาม" : "สร้างกิจกรรมประเมินใหม่";
      }

      // เติมข้อมูลพื้นฐาน
      $("edit-title").value = act ? act.title || "" : "";
      $("edit-code").value = act ? getActCode(act) : generateActivityCode();
      $("edit-organizer").value = act ? getActOrganizer(act) : "ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์";
      $("edit-date").value = act ? (getActDate(act) || today).slice(0, 10) : today;
      $("edit-location").value = act ? getActLocation(act) : "";
      $("edit-academic-year").value = act && act.academic_year ? act.academic_year : academicYear;
      $("edit-fiscal-year").value = act && act.fiscal_year ? act.fiscal_year : fiscalYear;
      $("edit-target-count").value = act ? Number(act.target_count || 0) : 100;
      $("edit-is-open").checked = act ? isActOpen(act) : true;

      // เติมสวิตช์ข้อมูลทั่วไป 5 ช่อง
      $("edit-collect-student-id").checked = act ? act.collect_student_id !== false : true;
      $("edit-collect-faculty").checked = act ? act.collect_faculty !== false : true;
      $("edit-collect-year-level").checked = act ? Boolean(act.collect_year_level) : false;
      $("edit-collect-gender").checked = act ? Boolean(act.collect_gender) : false;
      $("edit-collect-role").checked = act ? Boolean(act.collect_role) : false;

      // พรีวิวโปสเตอร์
      const posterFile = $("edit-poster-file");
      if (posterFile) posterFile.value = "";
      $("edit-poster-url-hidden").value = act && act.poster_url ? act.poster_url : "";
      AdminActivities.updatePosterPreview(act && act.poster_url ? act.poster_url : "", "");

      // ผู้ดูแลร่วม (Co-admins)
      AdminActivities.renderCoAdminsCheckboxes(act);

      // ตรวจสอบโหมด Safe Edit (มีผู้ตอบ >= 1 คน)
      const respCount = act ? extractResponseCount(act) : 0;
      State.editingHasResponses = Boolean(act && respCount > 0);

      const safeBanner = $("editor-safe-edit-banner");
      if (safeBanner) {
        safeBanner.classList.toggle("hidden", !State.editingHasResponses);
      }

      const tplBtn = $("btn-apply-template");
      if (tplBtn) {
        tplBtn.classList.toggle("hidden", State.editingHasResponses);
      }

      // โหลดคำถามเดิมหรือใช้ Template กลางสำหรับกิจกรรมใหม่
      if (act) {
        try {
          Utils.setLoading(true, "กำลังโหลดชุดคำถาม...");
          State.editingQuestions = await AdminActivities.fetchQuestionsForActivity(act.id);
          if (!State.editingQuestions.length && !State.editingHasResponses) {
            State.editingQuestions = cloneDefaultQuestions();
          }
        } catch (err) {
          Utils.showToast(`โหลดคำถามไม่สำเร็จ: ${err.message || err}`, "error");
          State.editingQuestions = [];
        } finally {
          Utils.setLoading(false);
        }
      } else {
        State.editingQuestions = cloneDefaultQuestions();
      }

      AdminActivities.renderEditorQuestions();
      modal.classList.remove("hidden");
    },

    closeEditor() {
      const modal = $("modal-activity-editor");
      if (modal) modal.classList.add("hidden");
      State.editingActivityId = null;
      State.editingPosterFile = null;
      State.editingQuestions = [];
    },

    renderCoAdminsCheckboxes(act) {
      const wrap = $("edit-coadmins-container");
      if (!wrap) return;
      const ownerId = act ? act.created_by : State.user ? State.user.id : null;
      const selected = new Set(Array.isArray(act && act.co_admin_ids) ? act.co_admin_ids : []);
      const candidates = (State.staffList || []).filter(
        (s) => s.is_active !== false && s.role !== "super_admin" && s.id !== ownerId
      );

      if (!candidates.length) {
        wrap.innerHTML = `<span class="text-xs text-slate-400">ไม่มีรายชื่อเจ้าหน้าที่อื่นให้เลือกเพิ่ม</span>`;
        return;
      }

      wrap.innerHTML = candidates
        .map(
          (s) => `
            <label class="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-violet-50/70 border border-violet-100 text-xs text-slate-700 cursor-pointer hover:bg-violet-100/70">
              <input
                type="checkbox"
                name="edit-coadmin"
                value="${escapeHtml(s.id)}"
                ${selected.has(s.id) ? "checked" : ""}
                class="rounded text-violet-600 focus:ring-violet-500"
              />
              <span>${escapeHtml(s.full_name || s.email)}</span>
            </label>
          `
        )
        .join("");
    },

    updatePosterPreview(url, infoText) {
      const previewEl = $("edit-poster-preview");
      const infoEl = $("edit-poster-info");
      const removeBtn = $("btn-remove-poster");
      if (previewEl) {
        if (url) {
          previewEl.innerHTML = `<img src="${escapeHtml(url)}" alt="โปสเตอร์กิจกรรม" class="w-full h-full object-cover" />`;
        } else {
          previewEl.innerHTML = `
            <div class="w-full h-full flex flex-col items-center justify-center text-violet-400 text-xs p-3 text-center">
              <span class="text-2xl mb-1">🖼️</span>
              <span>ยังไม่ได้อัปโหลดโปสเตอร์ (ระบบจะสร้างปกพาสเทลให้อัตโนมัติ)</span>
            </div>
          `;
        }
      }
      if (infoEl) infoEl.textContent = infoText || "รองรับ JPG, PNG, WebP (ระบบบีบอัดให้อัตโนมัติ < 150 KB)";
      if (removeBtn) removeBtn.classList.toggle("hidden", !url);
    },

    async handlePosterSelect(e) {
      const file = e.target && e.target.files ? e.target.files[0] : null;
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        Utils.showToast("กรุณาเลือกไฟล์รูปภาพเท่านั้น (JPG, PNG, WebP)", "warning");
        return;
      }

      try {
        Utils.setLoading(true, "กำลังย่อและบีบอัดภาพโปสเตอร์ (< 150 KB)...");
        const { blob, ext } = await compressPosterImage(file);
        State.editingPosterFile = { blob, ext };
        posterRemovedFlag = false;

        const previewUrl = URL.createObjectURL(blob);
        const origKb = (file.size / 1024).toFixed(1);
        const newKb = (blob.size / 1024).toFixed(1);
        AdminActivities.updatePosterPreview(
          previewUrl,
          `บีบอัดแล้ว: ${origKb} KB → ${newKb} KB (${ext.toUpperCase()}) พร้อมอัปโหลด`
        );
        Utils.showToast(`บีบอัดโปสเตอร์เหลือ ${newKb} KB เรียบร้อยแล้ว`, "success");
      } catch (err) {
        console.error("Compress poster error:", err);
        Utils.showToast(`บีบอัดรูปภาพไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    clearPosterSelection() {
      State.editingPosterFile = null;
      posterRemovedFlag = true;
      const posterFile = $("edit-poster-file");
      if (posterFile) posterFile.value = "";
      $("edit-poster-url-hidden").value = "";
      AdminActivities.updatePosterPreview("", "นำภาพโปสเตอร์ออกแล้ว (จะใช้ปกพาสเทลอัตโนมัติเมื่อบันทึก)");
    },

    applyDefaultTemplate() {
      if (State.editingHasResponses) {
        Utils.showToast("กิจกรรมมีผู้ตอบแล้ว ไม่สามารถเขียนทับชุดคำถามเดิมด้วย Template ได้", "warning");
        return;
      }
      if (State.editingQuestions.length > 0 && !window.confirm("แทนที่รายการคำถามปัจจุบันด้วยชุดคำถามมาตรฐานใช่หรือไม่?")) {
        return;
      }
      State.editingQuestions = cloneDefaultQuestions();
      AdminActivities.renderEditorQuestions();
      Utils.showToast("นำเข้าชุดคำถามมาตรฐาน (5 ข้อประเมิน + 2 ข้อปลายเปิด) เรียบร้อยแล้ว", "success");
    },

    addQuestion(type) {
      AdminActivities.syncQuestionsFromDom();
      State.editingQuestions.push({
        id: `tmp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        _isNew: true,
        question_type: type === "open_text" ? "open_text" : "rating",
        category: "",
        question_text: "",
        is_overall: false,
        is_required: type !== "open_text",
        min_length: 0,
        sort_order: State.editingQuestions.length + 1,
        is_active: true
      });
      AdminActivities.renderEditorQuestions();
    },

    syncQuestionsFromDom() {
      const container = $("editor-questions-list");
      if (!container) return;
      container.querySelectorAll("[data-q-index]").forEach((row) => {
        const idx = Number(row.getAttribute("data-q-index"));
        const q = State.editingQuestions[idx];
        if (!q) return;

        const catInput = row.querySelector("[data-q-field='category']");
        const textInput = row.querySelector("[data-q-field='question_text']");
        const reqInput = row.querySelector("[data-q-field='is_required']");
        const overallInput = row.querySelector("[data-q-field='is_overall']");
        const minLenInput = row.querySelector("[data-q-field='min_length']");

        if (catInput) q.category = catInput.value.trim();
        if (textInput) q.question_text = textInput.value.trim();
        if (reqInput) q.is_required = reqInput.checked;
        if (overallInput) q.is_overall = overallInput.checked;
        if (minLenInput) q.min_length = Math.max(0, Number(minLenInput.value || 0));
      });
    },

    renderEditorQuestions() {
      const container = $("editor-questions-list");
      if (!container) return;

      if (!State.editingQuestions.length) {
        container.innerHTML = `
          <div class="p-6 text-center rounded-2xl border border-dashed border-violet-200 text-sm text-slate-400">
            ยังไม่มีข้อคำถาม กรุณากดปุ่ม "ใช้ Template มาตรฐาน" หรือเพิ่มข้อคำถามด้านบน
          </div>
        `;
        return;
      }

      const safeMode = State.editingHasResponses;

      container.innerHTML = State.editingQuestions
        .map((q, idx) => {
          const isOpenText = q.question_type === "open_text";
          const isLocked = safeMode && !q._isNew;
          const isHidden = q.is_active === false;

          return `
            <div
              data-q-index="${idx}"
              class="p-3.5 rounded-2xl border ${
                isHidden
                  ? "bg-slate-50 border-slate-200 opacity-65"
                  : isOpenText
                  ? "bg-pink-50/40 border-pink-100"
                  : "bg-violet-50/40 border-violet-100"
              } space-y-2.5"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="w-6 h-6 rounded-full bg-white border border-violet-200 text-violet-700 text-xs font-bold flex items-center justify-center">
                    ${idx + 1}
                  </span>
                  <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    isOpenText ? "bg-pink-100 text-pink-700" : "bg-violet-100 text-violet-700"
                  }">
                    ${isOpenText ? "ปลายเปิด / ข้อเสนอแนะ" : "สเกลคะแนน 1–5"}
                  </span>
                  ${
                    isLocked
                      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">Safe Edit</span>`
                      : ""
                  }
                  ${
                    isHidden
                      ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-600">ซ่อนไว้ (Soft Delete)</span>`
                      : ""
                  }
                </div>

                <div class="flex items-center gap-1">
                  ${
                    !isLocked
                      ? `
                        <button
                          type="button"
                          data-q-move="up"
                          data-idx="${idx}"
                          ${idx === 0 ? "disabled" : ""}
                          class="px-2 py-1 rounded-lg text-xs border border-slate-200 bg-white hover:bg-violet-50 disabled:opacity-40"
                          title="เลื่อนขึ้น"
                        >↑</button>
                        <button
                          type="button"
                          data-q-move="down"
                          data-idx="${idx}"
                          ${idx === State.editingQuestions.length - 1 ? "disabled" : ""}
                          class="px-2 py-1 rounded-lg text-xs border border-slate-200 bg-white hover:bg-violet-50 disabled:opacity-40"
                          title="เลื่อนลง"
                        >↓</button>
                        <button
                          type="button"
                          data-q-remove="${idx}"
                          class="px-2 py-1 rounded-lg text-xs border border-rose-200 text-rose-600 bg-white hover:bg-rose-50"
                        >ลบ</button>
                      `
                      : `
                        <button
                          type="button"
                          data-q-toggle-hide="${idx}"
                          class="px-2.5 py-1 rounded-lg text-xs border ${
                            isHidden
                              ? "border-emerald-200 text-emerald-700 bg-emerald-50"
                              : "border-amber-200 text-amber-700 bg-amber-50"
                          } font-medium"
                        >
                          ${isHidden ? "👁️ แสดงข้อนี้" : "🙈 ซ่อนข้อนี้"}
                        </button>
                      `
                  }
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                ${
                  !isOpenText
                    ? `
                      <div class="sm:col-span-4">
                        <input
                          type="text"
                          data-q-field="category"
                          value="${escapeHtml(q.category || "")}"
                          placeholder="หมวดหมู่ (ไม่บังคับ)"
                          class="cspd-input text-xs py-2"
                        />
                      </div>
                      <div class="sm:col-span-8">
                        <input
                          type="text"
                          data-q-field="question_text"
                          value="${escapeHtml(q.question_text || "")}"
                          placeholder="ข้อความคำถามความพึงพอใจ *"
                          class="cspd-input text-sm py-2"
                          required
                        />
                      </div>
                    `
                    : `
                      <div class="sm:col-span-12">
                        <input
                          type="text"
                          data-q-field="question_text"
                          value="${escapeHtml(q.question_text || "")}"
                          placeholder="หัวข้อคำถามปลายเปิด / ข้อเสนอแนะ *"
                          class="cspd-input text-sm py-2"
                          required
                        />
                      </div>
                    `
                }
              </div>

              <div class="flex flex-wrap items-center gap-4 text-xs text-slate-600 pt-0.5">
                <label class="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    data-q-field="is_required"
                    ${q.is_required ? "checked" : ""}
                    class="rounded text-violet-600"
                  />
                  <span>บังคับตอบ</span>
                </label>

                ${
                  !isOpenText
                    ? `
                      <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          data-q-field="is_overall"
                          data-overall-idx="${idx}"
                          ${q.is_overall ? "checked" : ""}
                          class="rounded text-pink-600"
                        />
                        <span class="font-medium text-pink-700">กำหนดเป็นข้อ "ความพึงพอใจโดยรวม"</span>
                      </label>
                    `
                    : `
                      <label class="inline-flex items-center gap-1.5">
                        <span>ขั้นต่ำ (ตัวอักษร):</span>
                        <input
                          type="number"
                          min="0"
                          max="500"
                          data-q-field="min_length"
                          value="${Number(q.min_length || 0)}"
                          class="w-20 px-2 py-1 rounded-lg border border-violet-200 bg-white text-xs"
                        />
                      </label>
                    `
                }
              </div>
            </div>
          `;
        })
        .join("");

      // ผูกปุ่มเลื่อนขึ้น-ลง / ลบ / ซ่อน / เลือกข้อภาพรวมได้เพียง 1 ข้อ
      container.querySelectorAll("[data-q-move]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminActivities.syncQuestionsFromDom();
          const idx = Number(btn.getAttribute("data-idx"));
          const dir = btn.getAttribute("data-q-move");
          const target = dir === "up" ? idx - 1 : idx + 1;
          if (target < 0 || target >= State.editingQuestions.length) return;
          // ในโหมด Safe Edit ห้ามย้ายข้ามข้อเก่าที่ล็อกไว้
          if (State.editingHasResponses && !State.editingQuestions[target]._isNew) return;
          const tmp = State.editingQuestions[idx];
          State.editingQuestions[idx] = State.editingQuestions[target];
          State.editingQuestions[target] = tmp;
          AdminActivities.renderEditorQuestions();
        });
      });

      container.querySelectorAll("[data-q-remove]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminActivities.syncQuestionsFromDom();
          const idx = Number(btn.getAttribute("data-q-remove"));
          State.editingQuestions.splice(idx, 1);
          AdminActivities.renderEditorQuestions();
        });
      });

      container.querySelectorAll("[data-q-toggle-hide]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminActivities.syncQuestionsFromDom();
          const idx = Number(btn.getAttribute("data-q-toggle-hide"));
          State.editingQuestions[idx].is_active = !State.editingQuestions[idx].is_active;
          AdminActivities.renderEditorQuestions();
        });
      });

      container.querySelectorAll("[data-overall-idx]").forEach((chk) => {
        chk.addEventListener("change", () => {
          if (!chk.checked) return;
          const keepIdx = Number(chk.getAttribute("data-overall-idx"));
          container.querySelectorAll("[data-overall-idx]").forEach((other) => {
            if (Number(other.getAttribute("data-overall-idx")) !== keepIdx) {
              other.checked = false;
            }
          });
        });
      });
    },

    async handleSaveActivity() {
      if (!sb) return;
      AdminActivities.syncQuestionsFromDom();

      const title = $("edit-title").value.trim();
      const code = $("edit-code").value.trim() || generateActivityCode();
      const organizer = $("edit-organizer").value.trim();
      const eventDate = $("edit-date").value;
      const location = $("edit-location").value.trim();
      const academicYear = Number($("edit-academic-year").value || deriveThaiYears(eventDate).academicYear);
      const fiscalYear = Number($("edit-fiscal-year").value || deriveThaiYears(eventDate).fiscalYear);
      const targetCount = Math.max(0, Number($("edit-target-count").value || 0));
      const isOpen = $("edit-is-open").checked;

      if (!title || !organizer || !eventDate) {
        Utils.showToast("กรุณากรอกชื่อกิจกรรม หน่วยงานผู้จัด และวันที่จัดกิจกรรมให้ครบถ้วน", "warning");
        return;
      }

      const validQuestions = State.editingQuestions.filter((q) => q.question_text.trim().length > 0);
      if (!validQuestions.length) {
        Utils.showToast("กรุณาระบุข้อคำถามอย่างน้อย 1 ข้อ", "warning");
        return;
      }

      const coAdminIds = Array.from(document.querySelectorAll("input[name='edit-coadmin']:checked")).map(
        (el) => el.value
      );

      try {
        Utils.setLoading(true, "กำลังบันทึกกิจกรรมและชุดคำถาม...");

        // 1) อัปโหลดโปสเตอร์ใหม่ (ถ้ามีการเลือกไฟล์)
        let posterUrl = posterRemovedFlag ? null : $("edit-poster-url-hidden").value.trim() || null;

        if (State.editingPosterFile && State.editingPosterFile.blob) {
          const { blob, ext } = State.editingPosterFile;
          const fileName = `poster_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
          const { error: upErr } = await sb.storage
            .from(CONFIG.POSTER_BUCKET)
            .upload(fileName, blob, {
              contentType: blob.type || (ext === "webp" ? "image/webp" : "image/jpeg"),
              cacheControl: "31536000",
              upsert: true
            });
          if (upErr) throw new Error(`อัปโหลดโปสเตอร์ไม่สำเร็จ: ${upErr.message}`);

          const { data: pubData } = sb.storage.from(CONFIG.POSTER_BUCKET).getPublicUrl(fileName);
          posterUrl = pubData ? pubData.publicUrl : posterUrl;
        }

        const payload = {
          title,
          activity_code: code,
          organizer,
          event_date: eventDate,
          location,
          academic_year: academicYear,
          fiscal_year: fiscalYear,
          target_count: targetCount,
          is_open: isOpen,
          poster_url: posterUrl,
          collect_student_id: $("edit-collect-student-id").checked,
          collect_faculty: $("edit-collect-faculty").checked,
          collect_year_level: $("edit-collect-year-level").checked,
          collect_gender: $("edit-collect-gender").checked,
          collect_role: $("edit-collect-role").checked,
          co_admin_ids: coAdminIds
        };

        let savedActivityId = State.editingActivityId;

        // 2) บันทึกกิจกรรม (Insert / Update)
        if (savedActivityId) {
          const { error: updErr } = await sb.from("activities").update(payload).eq("id", savedActivityId);
          if (updErr) throw updErr;
        } else {
          payload.created_by = State.user ? State.user.id : null;
          const { data: insData, error: insErr } = await sb
            .from("activities")
            .insert(payload)
            .select("id")
            .single();
          if (insErr) throw insErr;
          savedActivityId = insData.id;
        }

        // 3) บันทึกชุดคำถามตามกติกา Safe Edit
        if (State.editingActivityId && State.editingHasResponses) {
          // โหมด Safe Edit: อัปเดตข้อเดิม (คง UUID) และเพิ่มเฉพาะข้อใหม่
          for (let i = 0; i < validQuestions.length; i++) {
            const q = validQuestions[i];
            if (!q._isNew) {
              const { error: qUpdErr } = await sb
                .from(questionsTableName)
                .update({
                  category: q.category || null,
                  question_text: q.question_text,
                  is_overall: Boolean(q.is_overall),
                  is_required: Boolean(q.is_required),
                  min_length: Number(q.min_length || 0),
                  is_active: q.is_active !== false
                })
                .eq("id", q.id);
              if (qUpdErr) throw qUpdErr;
            } else {
              const { error: qInsErr } = await sb.from(questionsTableName).insert({
                activity_id: savedActivityId,
                question_type: q.question_type,
                category: q.category || null,
                question_text: q.question_text,
                is_overall: Boolean(q.is_overall),
                is_required: Boolean(q.is_required),
                min_length: Number(q.min_length || 0),
                sort_order: i + 1,
                is_active: q.is_active !== false
              });
              if (qInsErr) throw qInsErr;
            }
          }
        } else {
          // กิจกรรมใหม่ หรือยังไม่มีผู้ตอบ: เขียนทับชุดคำถามใหม่ทั้งหมด
          if (State.editingActivityId) {
            const { error: delQErr } = await sb
              .from(questionsTableName)
              .delete()
              .eq("activity_id", savedActivityId);
            if (delQErr) throw delQErr;
          }

          const rowsToInsert = validQuestions.map((q, idx) => ({
            activity_id: savedActivityId,
            question_type: q.question_type,
            category: q.category || null,
            question_text: q.question_text,
            is_overall: Boolean(q.is_overall),
            is_required: Boolean(q.is_required),
            min_length: Number(q.min_length || 0),
            sort_order: idx + 1,
            is_active: q.is_active !== false
          }));

          const { error: insQErr } = await sb.from(questionsTableName).insert(rowsToInsert);
          if (insQErr) throw insQErr;
        }

        await Utils.logAudit(
          State.editingActivityId ? "update_activity" : "create_activity",
          "activity",
          savedActivityId,
          { title, code, safe_edit: State.editingHasResponses }
        );

        Utils.showToast("บันทึกกิจกรรมเรียบร้อยแล้ว", "success");
        AdminActivities.closeEditor();
        await AdminActivities.loadAdminActivities(false);
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.loadPublicActivities(false);
      } catch (err) {
        console.error("Save activity error:", err);
        Utils.showToast(`บันทึกกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error", 5500);
      } finally {
        Utils.setLoading(false);
      }
    },

    // =======================================================================
    // Pastel QR Code Poster Modal & PNG Download
    // =======================================================================
    async openQrModal(act) {
      currentQrActivity = act;
      const modal = $("modal-qr");
      if (!modal) return;

      const directUrl = Utils.buildEvalUrl(act.id);
      const titleEl = $("qr-modal-title");
      const linkInput = $("qr-direct-link-input");
      if (titleEl) titleEl.textContent = act.title;
      if (linkInput) linkInput.value = directUrl;

      modal.classList.remove("hidden");
      await AdminActivities.renderQrPosterCanvas(act, directUrl);
    },

    closeQrModal() {
      const modal = $("modal-qr");
      if (modal) modal.classList.add("hidden");
      currentQrActivity = null;
    },

    async renderQrPosterCanvas(act, directUrl) {
      const canvas = $("qr-poster-canvas");
      if (!canvas) return;

      const W = 1080;
      const H = 1380;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");

      // พื้นหลังไล่เฉดม่วง–ชมพูพาสเทล
      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, "#ede9fe");
      bgGrad.addColorStop(0.5, "#f5d0fe");
      bgGrad.addColorStop(1, "#fce7f3");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // วงกลมตกแต่งนุ่มๆ
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.beginPath();
      ctx.arc(960, 140, 200, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(110, 1240, 220, 0, Math.PI * 2);
      ctx.fill();

      // แถบหัวข้อหน่วยงาน
      drawRoundedRect(ctx, 210, 74, 660, 56, 28);
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.fill();
      ctx.fillStyle = "#6d28d9";
      ctx.font = '600 24px "Noto Sans Thai", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(CONFIG.ORG_NAME, W / 2, 110);

      // ชื่อระบบ
      ctx.fillStyle = "#3b0764";
      ctx.font = '700 44px "Noto Sans Thai", sans-serif';
      ctx.fillText("แบบประเมินความพึงพอใจกิจกรรม", W / 2, 196);

      // การ์ดสีขาวตรงกลาง
      drawRoundedRect(ctx, 84, 236, W - 168, 1020, 44);
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(124, 58, 237, 0.16)";
      ctx.shadowBlur = 32;
      ctx.shadowOffsetY = 12;
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      // ชื่อกิจกรรม (ตัดบรรทัดภาษาไทยอัตโนมัติ)
      ctx.fillStyle = "#2e1065";
      ctx.font = '700 36px "Noto Sans Thai", sans-serif';
      const titleLines = wrapThaiText(ctx, act.title, W - 260, 3);
      let cursorY = 312;
      titleLines.forEach((line) => {
        ctx.fillText(line, W / 2, cursorY);
        cursorY += 48;
      });

      // หน่วยงานผู้จัด
      ctx.fillStyle = "#db2777";
      ctx.font = '600 25px "Noto Sans Thai", sans-serif';
      ctx.fillText(getActOrganizer(act).slice(0, 52), W / 2, cursorY + 12);

      // สร้าง QR Code สีม่วงเข้มลงบน Canvas ย่อยแล้วนำมาวาง
      const qrSize = 540;
      const qrX = (W - qrSize) / 2;
      const qrY = Math.max(465, cursorY + 52);

      drawRoundedRect(ctx, qrX - 24, qrY - 24, qrSize + 48, qrSize + 48, 32);
      ctx.fillStyle = "#faf5ff";
      ctx.fill();
      ctx.strokeStyle = "#e9d5ff";
      ctx.lineWidth = 3;
      ctx.stroke();

      if (global.QRCode && typeof global.QRCode.toCanvas === "function") {
        const tmpCanvas = document.createElement("canvas");
        await global.QRCode.toCanvas(tmpCanvas, directUrl, {
          width: qrSize,
          margin: 2,
          color: {
            dark: "#3b0764",
            light: "#ffffff"
          },
          errorCorrectionLevel: "M"
        });
        ctx.drawImage(tmpCanvas, qrX, qrY, qrSize, qrSize);
      } else {
        ctx.fillStyle = "#64748b";
        ctx.font = '500 24px "Noto Sans Thai", sans-serif';
        ctx.fillText("ไม่สามารถโหลดไลบรารี QR Code ได้", W / 2, qrY + qrSize / 2);
      }

      // รายละเอียดวัน-สถานที่ และรหัสกิจกรรม
      const metaY = qrY + qrSize + 68;
      ctx.fillStyle = "#475569";
      ctx.font = '500 24px "Noto Sans Thai", sans-serif';
      const datePlace = `📅 ${formatThaiDate(getActDate(act))}   |   📍 ${getActLocation(act).slice(0, 34)}`;
      ctx.fillText(datePlace, W / 2, metaY);

      const code = getActCode(act);
      if (code) {
        ctx.fillStyle = "#7c3aed";
        ctx.font = '700 24px "Noto Sans Thai", sans-serif';
        ctx.fillText(`รหัสกิจกรรม: ${code}`, W / 2, metaY + 42);
      }

      // ข้อความท้ายโปสเตอร์
      ctx.fillStyle = "#6b21a8";
      ctx.font = '600 26px "Noto Sans Thai", sans-serif';
      ctx.fillText("📱 สแกน QR Code ด้วยกล้องมือถือเพื่อทำแบบประเมินออนไลน์", W / 2, 1320);
    },

    downloadQrPoster() {
      const canvas = $("qr-poster-canvas");
      if (!canvas || !currentQrActivity) return;
      const code = getActCode(currentQrActivity) || currentQrActivity.id.slice(0, 8);
      const link = document.createElement("a");
      link.download = `QR_${code}_CSPD_Smart_Eval.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      Utils.showToast("ดาวน์โหลดภาพโปสเตอร์ QR Code เรียบร้อยแล้ว", "success");
    },

    // =======================================================================
    // Tab 4: Staff Accounts Management (Super Admin Only)
    // =======================================================================
    async loadStaffAccounts(showToastOnDone = false) {
      if (!sb) return;
      try {
        const { data, error } = await sb
          .from("profiles")
          .select("*")
          .order("role", { ascending: false })
          .order("full_name", { ascending: true });

        if (error) throw error;
        State.staffList = data || [];
        AdminActivities.renderStaffTable();
        if (showToastOnDone) {
          Utils.showToast("อัปเดตรายชื่อเจ้าหน้าที่เรียบร้อยแล้ว", "success");
        }
      } catch (err) {
        console.warn("Load staff accounts error:", err);
        if (showToastOnDone) {
          Utils.showToast(`โหลดบัญชีเจ้าหน้าที่ไม่สำเร็จ: ${err.message || err}`, "error");
        }
      }
    },

    renderStaffTable() {
      const tbody = $("admin-users-tbody");
      if (!tbody) return;
      if (!State.staffList.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-slate-400">ไม่พบข้อมูลบัญชีเจ้าหน้าที่</td></tr>`;
        return;
      }

      tbody.innerHTML = State.staffList
        .map((staff) => {
          const isSelf = State.user && staff.id === State.user.id;
          const isSuper = staff.role === "super_admin";
          const active = staff.is_active !== false;

          return `
            <tr class="border-b border-violet-50 hover:bg-violet-50/30">
              <td class="py-3 px-4">
                <div class="font-semibold text-slate-800">
                  ${escapeHtml(staff.full_name || "(ยังไม่ตั้งชื่อ)")}
                  ${isSelf ? '<span class="ml-1.5 text-[11px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700">คุณ</span>' : ""}
                </div>
              </td>
              <td class="py-3 px-4 text-sm text-slate-600">${escapeHtml(staff.email || "-")}</td>
              <td class="py-3 px-4">
                <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${
                  isSuper
                    ? "bg-pink-50 text-pink-700 border border-pink-200"
                    : "bg-violet-50 text-violet-700 border border-violet-200"
                }">
                  ${isSuper ? "Super Admin" : "Staff"}
                </span>
              </td>
              <td class="py-3 px-4">
                <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${
                  active
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-rose-50 text-rose-700 border border-rose-200"
                }">
                  ${active ? "ใช้งานอยู่" : "ปิดใช้งาน"}
                </span>
              </td>
              <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                <button
                  type="button"
                  data-staff-action="rename"
                  data-staff-id="${escapeHtml(staff.id)}"
                  class="btn-outline px-2.5 py-1 text-xs"
                >แก้ชื่อ</button>
                ${
                  !isSelf
                    ? `
                      <button
                        type="button"
                        data-staff-action="role"
                        data-staff-id="${escapeHtml(staff.id)}"
                        class="btn-soft px-2.5 py-1 text-xs"
                      >${isSuper ? "ปรับเป็น Staff" : "ปรับเป็น Super"}</button>
                      <button
                        type="button"
                        data-staff-action="toggle"
                        data-staff-id="${escapeHtml(staff.id)}"
                        class="px-2.5 py-1 text-xs rounded-xl border ${
                          active
                            ? "border-rose-200 text-rose-600 bg-rose-50/50 hover:bg-rose-100"
                            : "border-emerald-200 text-emerald-700 bg-emerald-50/50 hover:bg-emerald-100"
                        } font-medium"
                      >${active ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button>
                    `
                    : ""
                }
              </td>
            </tr>
          `;
        })
        .join("");

      tbody.querySelectorAll("[data-staff-action]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const action = btn.getAttribute("data-staff-action");
          const staffId = btn.getAttribute("data-staff-id");
          const staff = State.staffList.find((s) => s.id === staffId);
          if (!staff) return;

          if (action === "rename") {
            const nextName = window.prompt("ระบุชื่อ–สกุลเจ้าหน้าที่:", staff.full_name || "");
            if (nextName === null || !nextName.trim()) return;
            await AdminActivities.updateStaffField(staff, { full_name: nextName.trim() }, "rename_staff");
          } else if (action === "role") {
            const nextRole = staff.role === "super_admin" ? "staff" : "super_admin";
            if (!window.confirm(`ยืนยันเปลี่ยนสิทธิ์ของ ${staff.email} เป็น ${nextRole} ใช่หรือไม่?`)) return;
            await AdminActivities.updateStaffField(staff, { role: nextRole }, "change_staff_role");
          } else if (action === "toggle") {
            const nextActive = staff.is_active === false;
            if (
              !window.confirm(
                `ยืนยัน${nextActive ? "เปิดใช้งาน" : "ปิดใช้งาน"}บัญชี ${staff.email} ใช่หรือไม่?`
              )
            ) {
              return;
            }
            await AdminActivities.updateStaffField(staff, { is_active: nextActive }, "toggle_staff_active");
          }
        });
      });
    },

    async updateStaffField(staff, patch, auditAction) {
      if (!sb) return;
      try {
        Utils.setLoading(true, "กำลังอัปเดตข้อมูลบัญชีเจ้าหน้าที่...");
        const { error } = await sb.from("profiles").update(patch).eq("id", staff.id);
        if (error) throw error;
        await Utils.logAudit(auditAction, "profile", staff.id, { email: staff.email, ...patch });
        Utils.showToast("บันทึกข้อมูลบัญชีเจ้าหน้าที่เรียบร้อยแล้ว", "success");
        await AdminActivities.loadStaffAccounts(false);
        if (State.user && staff.id === State.user.id && patch.full_name) {
          State.profile.full_name = patch.full_name;
          AdminActivities.updateNavState();
        }
      } catch (err) {
        Utils.showToast(`อัปเดตบัญชีไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    // =======================================================================
    // Tab 5: Audit Logs (Super Admin Only)
    // =======================================================================
    async loadAuditLogs(showToastOnDone = false) {
      if (!sb) return;
      const tbody = $("admin-audit-tbody");
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="4" class="py-8 text-center text-slate-400">กำลังโหลดประวัติการทำงาน...</td></tr>`;
      }

      try {
        const { data, error } = await sb
          .from("audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(120);

        if (error) throw error;
        auditLogsCache = data || [];
        AdminActivities.renderAuditLogs();
        if (showToastOnDone) Utils.showToast("รีเฟรชประวัติ Audit Log แล้ว", "success");
      } catch (err) {
        console.error("Load audit logs error:", err);
        if (tbody) {
          tbody.innerHTML = `<tr><td colspan="4" class="py-8 text-center text-rose-500">โหลดข้อมูลไม่สำเร็จ: ${escapeHtml(err.message || err)}</td></tr>`;
        }
      }
    },

    renderAuditLogs() {
      const tbody = $("admin-audit-tbody");
      if (!tbody) return;
      const kw = ($("audit-filter-search") ? $("audit-filter-search").value : "").trim().toLowerCase();

      const filtered = auditLogsCache.filter((row) => {
        if (!kw) return true;
        const text = [row.actor_email, row.action, row.target_type, JSON.stringify(row.details || {})]
          .join(" ")
          .toLowerCase();
        return text.includes(kw);
      });

      if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="4" class="py-8 text-center text-slate-400">ไม่พบประวัติการทำงาน</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered
        .map((row) => {
          const detailText =
            row.details && typeof row.details === "object"
              ? Object.entries(row.details)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" | ")
              : String(row.details || "-");

          return `
            <tr class="border-b border-violet-50 hover:bg-violet-50/30 text-xs sm:text-sm">
              <td class="py-2.5 px-4 text-slate-500 whitespace-nowrap">${escapeHtml(formatThaiDateTime(row.created_at))}</td>
              <td class="py-2.5 px-4 font-medium text-slate-700">${escapeHtml(row.actor_email || "-")}</td>
              <td class="py-2.5 px-4">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200">
                  ${escapeHtml(row.action || "-")}
                </span>
              </td>
              <td class="py-2.5 px-4 text-slate-600 max-w-md truncate" title="${escapeHtml(detailText)}">
                ${escapeHtml(detailText || "-")}
              </td>
            </tr>
          `;
        })
        .join("");
    }
  };

  global.CSPD.AdminActivities = AdminActivities;
})(window);
