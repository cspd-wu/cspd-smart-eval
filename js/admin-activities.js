/* ==========================================================================
   CSPD Smart Eval — Admin Auth, Activity Management, Schedule Open/Close,
   Poster Compression, Template & Safe Edit, Pastel QR, Staff & Audit Log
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
  let isSavingActivity = false;
  let questionsTableName = "activity_questions";
  let cachedActivitySchema = null;
  let cachedQuestionSchema = null;
  let currentQrActivity = null;
  let auditLogsCache = [];
  let posterRemovedFlag = false;
  let coAdminsLoadFailed = false;

  // =========================================================================
  // Flexible Field Readers & Datetime Helpers
  // =========================================================================
  function getActCode(act) {
    return (act && (act.code || act.activity_code)) || "";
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

  function getActTargetCount(act) {
    if (!act) return null;
    const raw = act.target_participants ?? act.target_count;
    if (raw === null || raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function getActOpenAt(act) {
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

  function getActCloseAt(act) {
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

  function getActPosterUrl(act) {
    return (act && (act.poster_url || act.cover_url || act.image_url)) || "";
  }

  function isActOpen(act) {
    if (!act) return false;
    if (typeof act.is_open === "boolean") return act.is_open;
    if (typeof act.status === "string") return act.status.toLowerCase() === "open";
    return true;
  }

  function isOpenQuestionType(rawVal) {
    const v = String(rawVal || "").toLowerCase();
    return /open|text|feedback|comment|suggest|essay|part_?3|sec_?3/.test(v);
  }

  function getScheduleStatus(act) {
    if (!isActOpen(act)) {
      return {
        code: "closed",
        label: "○ ปิดรับประเมิน",
        badgeClass: "bg-slate-100 text-slate-600 border border-slate-200"
      };
    }

    const now = Date.now();
    const openAt = getActOpenAt(act);
    const closeAt = getActCloseAt(act);

    if (openAt) {
      const openMs = new Date(openAt).getTime();
      if (Number.isFinite(openMs) && now < openMs) {
        return {
          code: "scheduled",
          label: "⏳ รอถึงเวลาเปิด",
          badgeClass: "bg-amber-50 text-amber-700 border border-amber-200"
        };
      }
    }

    if (closeAt) {
      const closeMs = new Date(closeAt).getTime();
      if (Number.isFinite(closeMs) && now > closeMs) {
        return {
          code: "expired",
          label: "⌛ หมดเวลาประเมินแล้ว",
          badgeClass: "bg-rose-50 text-rose-700 border border-rose-200"
        };
      }
    }

    return {
      code: "open",
      label: "● เปิดรับประเมิน",
      badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200"
    };
  }

  // =========================================================================
  // General Info Fields Auto-Detector (Boolean Columns & JSONB Object/Array)
  // =========================================================================
  const GENERAL_JSON_EXACT = [
    "general_fields",
    "general_info_config",
    "general_config",
    "form_config",
    "fields_config",
    "field_config",
    "demographics_config",
    "demographic_config",
    "demographic_fields",
    "demographics",
    "part1_config",
    "part1_fields",
    "respondent_fields",
    "collect_fields",
    "enabled_fields",
    "form_settings"
  ];

  const GENERAL_FIELD_MATCHERS = {
    student_id: {
      exact: [
        "collect_student_id",
        "ask_student_id",
        "show_student_id",
        "enable_student_id",
        "require_student_id",
        "use_student_id",
        "include_student_id",
        "student_id_enabled"
      ],
      colRegex: /student_?id|std_?id/i,
      jsonKeyRegex: /student|std_?id|^sid$/i
    },
    faculty: {
      exact: [
        "collect_faculty",
        "ask_faculty",
        "show_faculty",
        "enable_faculty",
        "require_faculty",
        "use_faculty",
        "include_faculty",
        "faculty_enabled"
      ],
      colRegex:
        /^(collect|ask|show|enable|use|include|require|req|need|has|is_).*(faculty|school)|faculty_(enabled|required|visible|active)/i,
      jsonKeyRegex: /faculty|school/i
    },
    year_level: {
      exact: [
        "collect_year_level",
        "ask_year_level",
        "show_year_level",
        "enable_year_level",
        "require_year_level",
        "use_year_level",
        "include_year_level",
        "collect_year",
        "ask_year",
        "show_year",
        "enable_year",
        "require_year",
        "year_level_enabled"
      ],
      colRegex:
        /^(collect|ask|show|enable|use|include|require|req|need|has|is_).*(year_?level|year|class_?year|grade)|year_?level_(enabled|required|visible|active)/i,
      jsonKeyRegex: /year|class_?year|grade|level/i
    },
    gender: {
      exact: [
        "collect_gender",
        "ask_gender",
        "show_gender",
        "enable_gender",
        "require_gender",
        "use_gender",
        "include_gender",
        "gender_enabled"
      ],
      colRegex:
        /^(collect|ask|show|enable|use|include|require|req|need|has|is_).*(gender|sex)|gender_(enabled|required|visible|active)/i,
      jsonKeyRegex: /gender|sex/i
    },
    role: {
      exact: [
        "collect_role",
        "collect_status",
        "collect_participant_role",
        "collect_participant_status",
        "collect_respondent_status",
        "collect_user_status",
        "ask_role",
        "ask_status",
        "show_role",
        "show_status",
        "enable_role",
        "enable_status",
        "require_role",
        "require_status",
        "use_role",
        "use_status",
        "include_role",
        "include_status",
        "role_enabled",
        "status_enabled"
      ],
      colRegex:
        /^(collect|ask|show|enable|use|include|require|req|need|has|is_).*(role|participant_status|participant_type|respondent_status|respondent_type|user_status|user_type|status)|(role|participant_status)_(enabled|required|visible|active)/i,
      jsonKeyRegex: /role|status|participant|respondent/i
    }
  };

  function findGeneralJsonCol(row) {
    if (!row || typeof row !== "object") return null;
    const keys = Object.keys(row);
    for (const exact of GENERAL_JSON_EXACT) {
      if (keys.includes(exact)) return exact;
    }
    return (
      keys.find((k) => {
        if (k === "co_admin_ids" || k === "co_admins" || k === "responses") return false;
        if (!/(general|form|field|demo|part1|respondent|collect).*(field|config|setting|option|info)/i.test(k)) {
          return false;
        }
        const v = row[k];
        return v === null || v === undefined || typeof v === "object" || typeof v === "string";
      }) || null
    );
  }

  function findGeneralBoolCol(row, fieldKey) {
    if (!row || typeof row !== "object") return null;
    const keys = Object.keys(row);
    const matcher = GENERAL_FIELD_MATCHERS[fieldKey];
    if (!matcher) return null;
    for (const exact of matcher.exact) {
      if (keys.includes(exact)) return exact;
    }
    return (
      keys.find((k) => {
        if (!matcher.colRegex.test(k)) return false;
        const v = row[k];
        return v === null || v === undefined || typeof v === "boolean";
      }) || null
    );
  }

  function parseJsonMaybe(val) {
    if (typeof val !== "string") return val;
    const trimmed = val.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return JSON.parse(trimmed);
      } catch (_) {
        return val;
      }
    }
    return val;
  }

  function getGeneralFieldFlags(act) {
    const defaults = { student_id: true, faculty: true, year_level: false, gender: false, role: false };
    if (!act || typeof act !== "object") return defaults;

    const result = { ...defaults };
    const jsonCol = findGeneralJsonCol(act);
    const jsonVal = jsonCol ? parseJsonMaybe(act[jsonCol]) : null;

    Object.keys(GENERAL_FIELD_MATCHERS).forEach((fieldKey) => {
      const matcher = GENERAL_FIELD_MATCHERS[fieldKey];
      let resolved;

      if (Array.isArray(jsonVal)) {
        resolved = jsonVal.some((item) => matcher.jsonKeyRegex.test(String(item || "")));
      } else if (jsonVal && typeof jsonVal === "object") {
        const matchedKey = Object.keys(jsonVal).find((k) => matcher.jsonKeyRegex.test(k));
        if (matchedKey !== undefined) {
          const v = jsonVal[matchedKey];
          if (typeof v === "boolean") {
            resolved = v;
          } else if (v && typeof v === "object") {
            const flag = v.enabled ?? v.show ?? v.active ?? v.visible ?? v.collect ?? v.required;
            if (typeof flag === "boolean") resolved = flag;
          }
        }
      }

      if (resolved === undefined) {
        const boolCol = findGeneralBoolCol(act, fieldKey);
        if (boolCol && typeof act[boolCol] === "boolean") {
          resolved = act[boolCol];
        }
      }

      if (typeof resolved === "boolean") {
        result[fieldKey] = resolved;
      }
    });

    return result;
  }

  function toLocalDatetimeInputValue(isoStr) {
    if (!isoStr) return "";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  }

  function fromLocalDatetimeInputValue(val) {
    if (!val || !String(val).trim()) return null;
    const dt = new Date(val);
    if (Number.isNaN(dt.getTime())) return null;
    return dt.toISOString();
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

  function generateActivityCode(excludedCodes = [], forceRandom = false) {
    const used = new Set(
      (State.adminActivities || [])
        .map((a) => getActCode(a).trim().toLowerCase())
        .filter(Boolean)
    );
    (excludedCodes || []).forEach((c) => {
      if (c) used.add(String(c).trim().toLowerCase());
    });

    if (!forceRandom) {
      let maxNum = 1000;
      used.forEach((c) => {
        const m = c.match(/^act-(\d+)$/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      });

      let nextNum = maxNum + 1;
      for (let i = 0; i < 500; i++) {
        const candidate = `ACT-${nextNum}`;
        if (!used.has(candidate.toLowerCase())) return candidate;
        nextNum += 1;
      }
    }

    for (let i = 0; i < 50; i++) {
      const rand = Math.floor(10000 + Math.random() * 90000);
      const candidate = `ACT-${rand}`;
      if (!used.has(candidate.toLowerCase())) return candidate;
    }
    return `ACT-${String(Date.now()).slice(-6)}`;
  }

  function isDuplicateCodeError(err) {
    const msg = String((err && err.message) || err || "").toLowerCase();
    const code = String((err && err.code) || "");
    return code === "23505" || msg.includes("activities_code_key") || (msg.includes("duplicate key") && msg.includes("code"));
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

  // =========================================================================
  // Runtime Schema Auto-Detection & Safe Database Mutation
  // =========================================================================
  function buildSchemaFromRow(sampleRow, defs) {
    const keys = sampleRow ? new Set(Object.keys(sampleRow)) : null;
    const result = { hasSample: Boolean(keys), keys };
    Object.entries(defs).forEach(([prop, { candidates, fallback }]) => {
      if (!keys) {
        result[prop] = fallback;
        return;
      }
      const found = candidates.find((c) => keys.has(c));
      result[prop] = found || null;
    });
    return result;
  }

  function detectTypeValues(rows, colName) {
    let ratingVal = "rating";
    let openVal = "open_text";
    if (!colName || !Array.isArray(rows) || !rows.length) {
      return { rating: ratingVal, open_text: openVal };
    }

    const distinct = Array.from(
      new Set(
        rows
          .map((r) => r[colName])
          .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
      )
    ).map(String);

    const foundRating = distinct.find((v) => /rating|scale|score|satis|likert|part_?2|sec_?2/i.test(v));
    const foundOpen = distinct.find((v) => /open|text|feedback|comment|suggest|essay|part_?3|sec_?3/i.test(v));

    if (foundRating) ratingVal = foundRating;
    if (foundOpen) openVal = foundOpen;

    if (!foundRating) {
      const overallRow = rows.find((r) => r.is_overall || r.is_overall_question);
      if (overallRow && overallRow[colName]) ratingVal = String(overallRow[colName]);
    }
    if (!foundOpen) {
      const otherVal = distinct.find((v) => v !== ratingVal);
      if (otherVal) openVal = otherVal;
    }

    return { rating: ratingVal, open_text: openVal };
  }

  async function getActivitySchema() {
    if (cachedActivitySchema && cachedActivitySchema.hasSample) return cachedActivitySchema;

    let sampleRow = State.adminActivities && State.adminActivities.length > 0 ? State.adminActivities[0] : null;
    if (!sampleRow && sb) {
      const { data } = await sb.from("activities").select("*").limit(1);
      if (Array.isArray(data) && data.length > 0) sampleRow = data[0];
    }

    cachedActivitySchema = buildSchemaFromRow(sampleRow, {
      code: { candidates: ["code", "activity_code"], fallback: "code" },
      organizer: { candidates: ["organizer", "organizer_unit", "organization", "department"], fallback: "organizer" },
      eventDate: { candidates: ["event_date", "activity_date", "date"], fallback: "event_date" },
      location: { candidates: ["location", "venue", "place"], fallback: "location" },
      academicYear: { candidates: ["academic_year"], fallback: "academic_year" },
      fiscalYear: { candidates: ["fiscal_year"], fallback: "fiscal_year" },
      targetCount: { candidates: ["target_participants", "target_count"], fallback: "target_participants" },
      isOpen: { candidates: ["is_open"], fallback: "is_open" },
      status: { candidates: ["status"], fallback: null },
      openAt: {
        candidates: ["open_at", "eval_open_at", "start_at", "eval_start_at", "open_time", "start_time", "open_datetime"],
        fallback: "open_at"
      },
      closeAt: {
        candidates: ["close_at", "eval_close_at", "end_at", "eval_end_at", "close_time", "end_time", "close_datetime"],
        fallback: "close_at"
      },
      posterUrl: { candidates: ["poster_url", "cover_url", "image_url"], fallback: "poster_url" },
      createdBy: { candidates: ["created_by", "owner_id"], fallback: "created_by" },
      generalJson: { candidates: GENERAL_JSON_EXACT, fallback: null },
      collectStudentId: { candidates: GENERAL_FIELD_MATCHERS.student_id.exact, fallback: "collect_student_id" },
      collectFaculty: { candidates: GENERAL_FIELD_MATCHERS.faculty.exact, fallback: "collect_faculty" },
      collectYearLevel: { candidates: GENERAL_FIELD_MATCHERS.year_level.exact, fallback: "collect_year_level" },
      collectGender: { candidates: GENERAL_FIELD_MATCHERS.gender.exact, fallback: "collect_gender" },
      collectRole: { candidates: GENERAL_FIELD_MATCHERS.role.exact, fallback: "collect_role" }
    });

    if (sampleRow) {
      const detectedJson = findGeneralJsonCol(sampleRow);
      if (detectedJson) {
        cachedActivitySchema.generalJson = detectedJson;
        cachedActivitySchema.sampleGeneralJson = parseJsonMaybe(sampleRow[detectedJson]);
      }
      cachedActivitySchema.collectStudentId = findGeneralBoolCol(sampleRow, "student_id");
      cachedActivitySchema.collectFaculty = findGeneralBoolCol(sampleRow, "faculty");
      cachedActivitySchema.collectYearLevel = findGeneralBoolCol(sampleRow, "year_level");
      cachedActivitySchema.collectGender = findGeneralBoolCol(sampleRow, "gender");
      cachedActivitySchema.collectRole = findGeneralBoolCol(sampleRow, "role");
    }

    return cachedActivitySchema;
  }

  async function getQuestionSchema() {
    if (cachedQuestionSchema && cachedQuestionSchema.hasSample) return cachedQuestionSchema;

    let sampleRows = [];
    if (sb) {
      let res = await sb.from(questionsTableName).select("*").limit(50);
      if (res.error) {
        const altTable = questionsTableName === "activity_questions" ? "questions" : "activity_questions";
        const alt = await sb.from(altTable).select("*").limit(50);
        if (!alt.error) {
          questionsTableName = altTable;
          res = alt;
        }
      }
      if (!res.error && Array.isArray(res.data)) {
        sampleRows = res.data;
      }
    }

    const sampleRow = sampleRows.length > 0 ? sampleRows[0] : null;
    const schema = buildSchemaFromRow(sampleRow, {
      sectionType: { candidates: ["section_type"], fallback: "section_type" },
      questionType: { candidates: ["question_type", "type"], fallback: null },
      category: { candidates: ["category", "category_name", "section_name", "group_name"], fallback: "category" },
      questionText: { candidates: ["question_text", "text", "label", "title"], fallback: "question_text" },
      isOverall: { candidates: ["is_overall", "is_overall_question"], fallback: "is_overall" },
      isRequired: { candidates: ["is_required", "required"], fallback: "is_required" },
      minLength: { candidates: ["min_length"], fallback: "min_length" },
      sortOrder: { candidates: ["sort_order", "order_index", "display_order"], fallback: "sort_order" },
      isActive: { candidates: ["is_active"], fallback: "is_active" },
      isHidden: { candidates: ["is_hidden", "is_deleted"], fallback: null }
    });

    schema.sectionTypeValues = detectTypeValues(sampleRows, schema.sectionType);
    schema.questionTypeValues = detectTypeValues(sampleRows, schema.questionType);

    cachedQuestionSchema = schema;
    return cachedQuestionSchema;
  }

  function buildActivityPayload(schema, data, isInsert, existingAct = null) {
    const payload = { title: data.title };

    if (schema.code) payload[schema.code] = data.code;
    if (schema.organizer) payload[schema.organizer] = data.organizer;
    if (schema.eventDate) payload[schema.eventDate] = data.eventDate;
    if (schema.location) payload[schema.location] = data.location;
    if (schema.academicYear) payload[schema.academicYear] = data.academicYear;
    if (schema.fiscalYear) payload[schema.fiscalYear] = data.fiscalYear;
    if (schema.targetCount) payload[schema.targetCount] = data.targetCount;
    if (schema.isOpen) payload[schema.isOpen] = data.isOpen;
    if (schema.status) payload[schema.status] = data.isOpen ? "open" : "closed";
    if (schema.openAt) payload[schema.openAt] = data.openAt;
    if (schema.closeAt) payload[schema.closeAt] = data.closeAt;
    if (schema.posterUrl) payload[schema.posterUrl] = data.posterUrl;
    if (isInsert && schema.createdBy && data.createdBy) payload[schema.createdBy] = data.createdBy;

    const fieldValues = {
      student_id: Boolean(data.collectStudentId),
      faculty: Boolean(data.collectFaculty),
      year_level: Boolean(data.collectYearLevel),
      gender: Boolean(data.collectGender),
      role: Boolean(data.collectRole)
    };

    if (schema.generalJson) {
      const existingRaw =
        existingAct && existingAct[schema.generalJson] !== undefined && existingAct[schema.generalJson] !== null
          ? parseJsonMaybe(existingAct[schema.generalJson])
          : schema.sampleGeneralJson;

      if (Array.isArray(existingRaw)) {
        const nextArr = [];
        Object.keys(fieldValues).forEach((fKey) => {
          if (!fieldValues[fKey]) return;
          const prevToken = existingRaw.find((item) => GENERAL_FIELD_MATCHERS[fKey].jsonKeyRegex.test(String(item || "")));
          nextArr.push(prevToken || fKey);
        });
        payload[schema.generalJson] = nextArr;
      } else {
        const nextObj = existingRaw && typeof existingRaw === "object" ? { ...existingRaw } : {};
        Object.keys(fieldValues).forEach((fKey) => {
          const regex = GENERAL_FIELD_MATCHERS[fKey].jsonKeyRegex;
          const matchedKeys = Object.keys(nextObj).filter((k) => regex.test(k));
          if (matchedKeys.length > 0) {
            matchedKeys.forEach((mk) => {
              const cur = nextObj[mk];
              if (cur && typeof cur === "object") {
                nextObj[mk] = { ...cur, enabled: fieldValues[fKey] };
              } else {
                nextObj[mk] = fieldValues[fKey];
              }
            });
          } else {
            nextObj[fKey] = fieldValues[fKey];
          }
        });
        payload[schema.generalJson] = nextObj;
      }
    }

    if (schema.collectStudentId) payload[schema.collectStudentId] = fieldValues.student_id;
    if (schema.collectFaculty) payload[schema.collectFaculty] = fieldValues.faculty;
    if (schema.collectYearLevel) payload[schema.collectYearLevel] = fieldValues.year_level;
    if (schema.collectGender) payload[schema.collectGender] = fieldValues.gender;
    if (schema.collectRole) payload[schema.collectRole] = fieldValues.role;

    return payload;
  }

  function buildQuestionRow(qSchema, activityId, q, sortIdx) {
    const qKey = q.question_type === "open_text" ? "open_text" : "rating";
    const row = {};
    if (activityId) row.activity_id = activityId;
    if (qSchema.sectionType) {
      row[qSchema.sectionType] = (qSchema.sectionTypeValues && qSchema.sectionTypeValues[qKey]) || qKey;
    }
    if (qSchema.questionType) {
      row[qSchema.questionType] = (qSchema.questionTypeValues && qSchema.questionTypeValues[qKey]) || qKey;
    }
    if (qSchema.category) row[qSchema.category] = q.category || null;
    if (qSchema.questionText) row[qSchema.questionText] = q.question_text;
    if (qSchema.isOverall) row[qSchema.isOverall] = Boolean(q.is_overall);
    if (qSchema.isRequired) row[qSchema.isRequired] = Boolean(q.is_required);
    if (qSchema.minLength) row[qSchema.minLength] = Number(q.min_length || 0);
    if (qSchema.sortOrder && typeof sortIdx === "number") row[qSchema.sortOrder] = sortIdx;
    if (qSchema.isActive) row[qSchema.isActive] = q.is_active !== false;
    if (qSchema.isHidden) row[qSchema.isHidden] = q.is_active === false;
    return row;
  }

  async function safeMutateRows(tableName, mode, rawPayload, matchId = null, returnSingle = false) {
    const aliasFallbacks = {
      code: "activity_code",
      activity_code: "code",
      organizer: "organizer_unit",
      event_date: "activity_date",
      location: "venue",
      target_participants: "target_count",
      target_count: "target_participants",
      is_open: "status",
      poster_url: "cover_url",
      section_type: "question_type",
      question_type: "section_type",
      question_text: "text",
      category: "category_name",
      sort_order: "order_index"
    };

    const openTypeFallbacks = ["open_ended", "open_text", "text", "feedback"];
    let openFallbackIdx = 0;

    const isArray = Array.isArray(rawPayload);
    let current = isArray ? rawPayload.map((r) => ({ ...r })) : { ...rawPayload };
    const droppedCols = [];

    for (let attempt = 0; attempt < 16; attempt++) {
      let query;
      if (mode === "insert") {
        query = sb.from(tableName).insert(current);
        if (returnSingle) query = query.select("*").single();
      } else {
        query = sb.from(tableName).update(current).eq("id", matchId);
        if (returnSingle) query = query.select("*").single();
      }

      const { data, error } = await query;
      if (!error) return { data, droppedCols };

      const msg = String(error.message || "");

      if (
        msg.toLowerCase().includes("check constraint") &&
        msg.toLowerCase().includes("section_type") &&
        openFallbackIdx < openTypeFallbacks.length
      ) {
        const nextOpenVal = openTypeFallbacks[openFallbackIdx++];
        const swapOpen = (obj) => {
          if (obj.section_type && isOpenQuestionType(obj.section_type)) {
            obj.section_type = nextOpenVal;
          }
        };
        if (isArray) current.forEach(swapOpen);
        else swapOpen(current);
        continue;
      }

      const match = msg.match(/Could not find the '([^']+)' column/i);
      if (!match) throw error;

      const missingCol = match[1];
      const nextAlias = aliasFallbacks[missingCol];

      const patchObj = (obj) => {
        if (!(missingCol in obj)) return;
        const val = obj[missingCol];
        delete obj[missingCol];
        if (nextAlias && !(nextAlias in obj) && !droppedCols.includes(nextAlias)) {
          obj[nextAlias] = nextAlias === "status" && typeof val === "boolean" ? (val ? "open" : "closed") : val;
        }
      };

      if (isArray) {
        current.forEach(patchObj);
      } else {
        patchObj(current);
      }
      droppedCols.push(missingCol);
    }

    throw new Error(`ไม่สามารถบันทึกข้อมูลลงตาราง ${tableName} ได้เนื่องจากโครงสร้างคอลัมน์ไม่ตรงกัน`);
  }

  // =========================================================================
  // บีบอัดภาพโปสเตอร์ฝั่ง Client ให้ขนาดไม่เกิน 150 KB (รองรับ WebP และ JPEG)
  // =========================================================================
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
  // Co-Admins Sync (อ่าน/เขียนตรงกับตาราง public.activity_co_admins)
  // =========================================================================
  async function fetchCoAdminIdsMap(activityIds = null) {
    const map = new Map();
    if (!sb) return null;

    let query = sb.from("activity_co_admins").select("activity_id, user_id");
    if (Array.isArray(activityIds) && activityIds.length > 0) {
      query = query.in("activity_id", activityIds);
    }

    const { data, error } = await query;
    if (error) {
      console.warn("Load activity_co_admins error:", error.message || error);
      return null;
    }

    (data || []).forEach((row) => {
      const aid = String(row.activity_id);
      if (!map.has(aid)) map.set(aid, []);
      map.get(aid).push(String(row.user_id));
    });
    return map;
  }

  async function syncCoAdmins(activityId, selectedUserIds) {
    if (!sb || !activityId) return;

    const cleanSelected = Array.from(
      new Set((selectedUserIds || []).map((id) => String(id).trim()).filter(Boolean))
    );

    const { data: existingRows, error: selErr } = await sb
      .from("activity_co_admins")
      .select("user_id")
      .eq("activity_id", activityId);
    if (selErr) throw selErr;

    const existingIds = new Set((existingRows || []).map((r) => String(r.user_id)));
    const selectedSet = new Set(cleanSelected);

    const toInsert = cleanSelected
      .filter((uid) => !existingIds.has(uid))
      .map((uid) => ({ activity_id: activityId, user_id: uid }));

    const toDelete = Array.from(existingIds).filter((uid) => !selectedSet.has(uid));

    // เพิ่มรายชื่อใหม่ก่อนลบรายชื่อเดิม เพื่อป้องกันกรณี Co-Admin เอาชื่อตัวเองออกแล้วสิทธิ์หลุดกลางคัน
    if (toInsert.length > 0) {
      const { error: insErr } = await sb.from("activity_co_admins").insert(toInsert);
      if (insErr) throw insErr;
    }

    if (toDelete.length > 0) {
      const { error: delErr } = await sb
        .from("activity_co_admins")
        .delete()
        .eq("activity_id", activityId)
        .in("user_id", toDelete);
      if (delErr) throw delErr;
    }
  }

  // =========================================================================
  // AdminActivities Module
  // =========================================================================
  const AdminActivities = {
    init() {
      if (isInitialized) return;
      isInitialized = true;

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

      document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tab = btn.getAttribute("data-admin-tab");
          AdminActivities.switchTab(tab);
        });
      });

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

      const closeEditorBtn = $("btn-close-editor");
      const cancelEditorBtn = $("btn-cancel-editor");
      if (closeEditorBtn) closeEditorBtn.addEventListener("click", () => AdminActivities.closeEditor());
      if (cancelEditorBtn) cancelEditorBtn.addEventListener("click", () => AdminActivities.closeEditor());

      const clearScheduleBtn = $("btn-clear-schedule");
      if (clearScheduleBtn) {
        clearScheduleBtn.addEventListener("click", () => {
          if ($("edit-open-at")) $("edit-open-at").value = "";
          if ($("edit-close-at")) $("edit-close-at").value = "";
          Utils.showToast("ล้างเวลาเปิด–ปิดแล้ว (ใช้สวิตช์เปิด–ปิดด้วยตนเอง)", "info", 2400);
        });
      }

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
          .order("created_at", { ascending: false });

        if (!resWithCount.error && Array.isArray(resWithCount.data)) {
          rows = resWithCount.data.map((r) => ({
            ...r,
            _responseCount: extractResponseCount(r)
          }));
        } else {
          const fallbackRes = await sb.from("activities").select("*");
          if (fallbackRes.error) throw fallbackRes.error;
          rows = (fallbackRes.data || []).map((r) => ({
            ...r,
            _responseCount: extractResponseCount(r)
          }));
        }

        rows.sort((a, b) => String(getActDate(b)).localeCompare(String(getActDate(a))));

        const prevCoAdminById = new Map(
          (State.adminActivities || []).map((a) => [
            String(a.id),
            Array.isArray(a.co_admin_ids) ? a.co_admin_ids : []
          ])
        );

        State.adminActivities = rows;
        if (rows.length > 0) {
          cachedActivitySchema = null;
          await getActivitySchema();
        }

        const coAdminMap = await fetchCoAdminIdsMap();
        rows.forEach((r) => {
          if (coAdminMap !== null) {
            r.co_admin_ids = coAdminMap.get(String(r.id)) || [];
          } else {
            r.co_admin_ids = prevCoAdminById.get(String(r.id)) || [];
          }
        });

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
        const st = getScheduleStatus(act).code;
        if (statusVal === "open" && st !== "open" && st !== "scheduled") return false;
        if (statusVal === "closed" && st !== "closed" && st !== "expired") return false;
        if (keyword) {
          const hay = [act.title, getActCode(act), getActOrganizer(act), getActLocation(act)]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(keyword)) return false;
        }
        return true;
      });

      const kpiTotal = $("admin-kpi-total");
      const kpiOpen = $("admin-kpi-open");
      const kpiResp = $("admin-kpi-responses");
      if (kpiTotal) kpiTotal.textContent = formatInt(filtered.length);
      if (kpiOpen) kpiOpen.textContent = formatInt(filtered.filter((a) => getScheduleStatus(a).code === "open").length);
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
          const schedStatus = getScheduleStatus(act);
          const openAt = getActOpenAt(act);
          const closeAt = getActCloseAt(act);
          const code = getActCode(act);
          const organizer = getActOrganizer(act);
          const location = getActLocation(act);
          const dateText = formatThaiDate(getActDate(act));
          const respCount = extractResponseCount(act);
          const target = getActTargetCount(act) || 0;
          const rateText = target > 0 ? ` (${((respCount / target) * 100).toFixed(1)}%)` : "";
          const manageable = canManageActivity(act);
          const deletable = Utils.canDeleteActivity
            ? Utils.canDeleteActivity(act, respCount)
            : manageable && (respCount === 0 || (State.profile && State.profile.role === "super_admin"));
          const fallbackSvg = getDefaultPosterSvg(act.title, organizer);
          const posterSrc = getActPosterUrl(act) || fallbackSvg;

          let scheduleText = "";
          if (openAt && closeAt) {
            scheduleText = `⏰ เปิดรับ: ${formatThaiDateTime(openAt)} – ${formatThaiDateTime(closeAt)}`;
          } else if (openAt) {
            scheduleText = `⏰ เปิดรับตั้งแต่: ${formatThaiDateTime(openAt)}`;
          } else if (closeAt) {
            scheduleText = `⏰ ปิดรับอัตโนมัติ: ${formatThaiDateTime(closeAt)}`;
          }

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
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold ${schedStatus.badgeClass}">
                    ${escapeHtml(schedStatus.label)}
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

                ${
                  scheduleText
                    ? `<div class="text-xs font-medium text-violet-700">${escapeHtml(scheduleText)}</div>`
                    : ""
                }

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
                        ${
                          deletable
                            ? `
                              <button
                                type="button"
                                data-act-action="delete"
                                data-act-id="${escapeHtml(act.id)}"
                                class="px-2 py-1.5 text-xs text-center rounded-xl border border-rose-200 text-rose-600 bg-rose-50/50 hover:bg-rose-100 font-medium transition-colors"
                              >
                                🗑️ ลบ
                              </button>
                            `
                            : `
                              <button
                                type="button"
                                disabled
                                title="กิจกรรมมีผู้ตอบแล้ว เฉพาะ Super Admin เท่านั้นที่ลบได้"
                                class="px-2 py-1.5 text-xs text-center rounded-xl border border-slate-200 text-slate-400 bg-slate-50 font-medium cursor-not-allowed"
                              >
                                🔒 ลบไม่ได้
                              </button>
                            `
                        }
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
        const schema = await getActivitySchema();
        const patch = {};
        if (schema.isOpen) patch[schema.isOpen] = nextOpen;
        if (schema.status) patch[schema.status] = nextOpen ? "open" : "closed";
        if (!Object.keys(patch).length) patch.is_open = nextOpen;

        await safeMutateRows("activities", "update", patch, act.id, false);

        if (schema.isOpen || "is_open" in act) act.is_open = nextOpen;
        if (schema.status || "status" in act) act.status = nextOpen ? "open" : "closed";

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
      const isSuper = Boolean(State.profile && State.profile.role === "super_admin");
      if (respCount > 0 && !isSuper) {
        Utils.showToast("กิจกรรมนี้มีผู้ตอบแล้ว เฉพาะ Super Admin เท่านั้นที่สามารถลบได้", "warning", 5000);
        return;
      }

      const warnMsg =
        respCount > 0
          ? `⚠️ กิจกรรม "${act.title}" มีผู้ตอบแบบประเมินแล้ว ${respCount} คน!\nหากลบ กิจกรรมและผลประเมินทั้งหมดจะหายไปถาวร ยืนยันการลบหรือไม่?`
          : `ยืนยันการลบกิจกรรม "${act.title}" ออกจากระบบอย่างถาวรหรือไม่?`;

      if (!window.confirm(warnMsg)) return;

      try {
        Utils.setLoading(true, "กำลังลบกิจกรรม...");
        const { data: deleted, error } = await sb
          .from("activities")
          .delete()
          .eq("id", act.id)
          .select("id");
        if (error) throw error;
        if (!Array.isArray(deleted) || deleted.length === 0) {
          await AdminActivities.loadAdminActivities(false);
          throw new Error("ไม่มีสิทธิ์ลบกิจกรรมนี้ (อาจมีผู้ตอบแบบประเมินเข้ามาแล้ว — เฉพาะ Super Admin เท่านั้นที่ลบได้)");
        }

        await Utils.logAudit("delete_activity", "activity", act.id, {
          title: act.title,
          had_responses: respCount
        });
        Utils.showToast("ลบกิจกรรมเรียบร้อยแล้ว", "success");
        await AdminActivities.loadAdminActivities(false);
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.loadPublicActivities(false);
      } catch (err) {
        Utils.showToast(`ลบกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error", 5500);
      } finally {
        Utils.setLoading(false);
      }
    },

    async duplicateActivity(act) {
      if (!sb || !canManageActivity(act)) return;
      if (!window.confirm(`ต้องการคัดลอกกิจกรรม "${act.title}" พร้อมชุดคำถามเป็นรายการใหม่ใช่หรือไม่?`)) return;

      try {
        Utils.setLoading(true, "กำลังคัดลอกกิจกรรมและคำถาม...");
        const schema = await getActivitySchema();
        const qSchema = await getQuestionSchema();
        const questions = await AdminActivities.fetchQuestionsForActivity(act.id);
        const flags = getGeneralFieldFlags(act);

        let inserted = null;
        const triedCodes = [];

        for (let attempt = 0; attempt < 4; attempt++) {
          const nextCode = generateActivityCode(triedCodes, attempt > 0);
          triedCodes.push(nextCode);

          const newPayload = buildActivityPayload(
            schema,
            {
              title: `${act.title} (สำเนา)`,
              code: nextCode,
              organizer: getActOrganizer(act),
              eventDate: getActDate(act) || new Date().toISOString().slice(0, 10),
              location: getActLocation(act),
              academicYear: act.academic_year || deriveThaiYears().academicYear,
              fiscalYear: act.fiscal_year || deriveThaiYears().fiscalYear,
              targetCount: getActTargetCount(act),
              isOpen: false,
              openAt: null,
              closeAt: null,
              posterUrl: getActPosterUrl(act) || null,
              collectStudentId: flags.student_id,
              collectFaculty: flags.faculty,
              collectYearLevel: flags.year_level,
              collectGender: flags.gender,
              collectRole: flags.role,
              createdBy: State.user ? State.user.id : null
            },
            true,
            act
          );

          try {
            const res = await safeMutateRows("activities", "insert", newPayload, null, true);
            inserted = res.data;
            break;
          } catch (insErr) {
            if (isDuplicateCodeError(insErr) && attempt < 3) continue;
            throw insErr;
          }
        }

        if (questions.length > 0 && inserted && inserted.id) {
          const qRows = questions
            .filter((q) => q.is_active !== false)
            .map((q, idx) => buildQuestionRow(qSchema, inserted.id, q, idx + 1));
          if (qRows.length > 0) {
            await safeMutateRows(questionsTableName, "insert", qRows, null, false);
          }
        }

        let coAdminSyncError = null;
        const newOwnerId = State.user ? String(State.user.id) : "";
        const sourceCoAdminIds = (Array.isArray(act.co_admin_ids) ? act.co_admin_ids : [])
          .map(String)
          .filter((id) => id && id !== newOwnerId);
        if (inserted && inserted.id && sourceCoAdminIds.length > 0) {
          try {
            await syncCoAdmins(inserted.id, sourceCoAdminIds);
          } catch (coErr) {
            console.error("Duplicate sync co-admins error:", coErr);
            coAdminSyncError = coErr;
          }
        }

        await Utils.logAudit("duplicate_activity", "activity", inserted.id, {
          source_id: act.id,
          title: inserted.title
        });

        if (coAdminSyncError) {
          Utils.showToast(
            `คัดลอกกิจกรรมแล้ว แต่คัดลอกผู้ดูแลร่วมไม่สำเร็จ: ${coAdminSyncError.message || coAdminSyncError}`,
            "warning",
            6000
          );
        } else {
          Utils.showToast("คัดลอกกิจกรรมเรียบร้อยแล้ว (ตั้งสถานะปิดรับไว้ชั่วคราว)", "success");
        }
        await AdminActivities.loadAdminActivities(false);
      } catch (err) {
        console.error("Duplicate error:", err);
        Utils.showToast(`คัดลอกกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error");
      } finally {
        Utils.setLoading(false);
      }
    },

    async fetchQuestionsForActivity(activityId) {
      let res = await sb.from(questionsTableName).select("*").eq("activity_id", activityId);

      if (res.error) {
        const altTable = questionsTableName === "activity_questions" ? "questions" : "activity_questions";
        const alt = await sb.from(altTable).select("*").eq("activity_id", activityId);
        if (!alt.error) {
          questionsTableName = altTable;
          res = alt;
        }
      }

      if (res.error) throw res.error;

      return (res.data || [])
        .map((q, idx) => {
          const rawType = q.section_type || q.question_type || q.type || "rating";
          const isOpenText = isOpenQuestionType(rawType);
          const isHidden = q.is_active === false || q.is_hidden === true || q.is_deleted === true;
          return {
            id: q.id,
            _isNew: false,
            question_type: isOpenText ? "open_text" : "rating",
            category: q.category || q.category_name || q.section_name || q.group_name || "",
            question_text: q.question_text || q.text || q.label || q.title || "",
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
        })
        .sort((a, b) => a.sort_order - b.sort_order);
    },

    // =======================================================================
    // Activity Editor Modal (Create / Edit + Schedule + Safe Edit + Poster)
    // =======================================================================
    async openEditor(act) {
      const modal = $("modal-activity-editor");
      if (!modal) return;

      State.editingActivityId = act ? act.id : null;
      State.editingPosterFile = null;
      posterRemovedFlag = false;
      coAdminsLoadFailed = false;

      const today = new Date().toISOString().slice(0, 10);
      const { academicYear, fiscalYear } = deriveThaiYears(act ? getActDate(act) : today);
      const flags = act
        ? getGeneralFieldFlags(act)
        : { student_id: true, faculty: true, year_level: false, gender: false, role: false };

      const modalTitle = $("editor-modal-title");
      if (modalTitle) {
        modalTitle.textContent = act ? "แก้ไขกิจกรรมและชุดคำถาม" : "สร้างกิจกรรมประเมินใหม่";
      }

      $("edit-title").value = act ? act.title || "" : "";
      $("edit-code").value = act ? getActCode(act) : generateActivityCode();
      $("edit-organizer").value = act ? getActOrganizer(act) : "ศูนย์ส่งเสริมและพัฒนานักศึกษา มหาวิทยาลัยวลัยลักษณ์";
      $("edit-date").value = act ? (getActDate(act) || today).slice(0, 10) : today;
      $("edit-location").value = act ? getActLocation(act) : "";
      $("edit-academic-year").value = act && act.academic_year ? act.academic_year : academicYear;
      $("edit-fiscal-year").value = act && act.fiscal_year ? act.fiscal_year : fiscalYear;

      const existingTarget = act ? getActTargetCount(act) : 100;
      $("edit-target-count").value = existingTarget !== null ? existingTarget : "";

      $("edit-is-open").checked = act ? isActOpen(act) : true;

      if ($("edit-open-at")) $("edit-open-at").value = act ? toLocalDatetimeInputValue(getActOpenAt(act)) : "";
      if ($("edit-close-at")) $("edit-close-at").value = act ? toLocalDatetimeInputValue(getActCloseAt(act)) : "";

      $("edit-collect-student-id").checked = flags.student_id;
      $("edit-collect-faculty").checked = flags.faculty;
      $("edit-collect-year-level").checked = flags.year_level;
      $("edit-collect-gender").checked = flags.gender;
      $("edit-collect-role").checked = flags.role;

      const posterFile = $("edit-poster-file");
      if (posterFile) posterFile.value = "";
      const existingPoster = act ? getActPosterUrl(act) : "";
      $("edit-poster-url-hidden").value = existingPoster;
      AdminActivities.updatePosterPreview(existingPoster, "");

      const respCount = act ? extractResponseCount(act) : 0;
      State.editingHasResponses = Boolean(act && respCount > 0);

      const safeBanner = $("editor-safe-edit-banner");
      if (safeBanner) safeBanner.classList.toggle("hidden", !State.editingHasResponses);

      const tplBtn = $("btn-apply-template");
      if (tplBtn) tplBtn.classList.toggle("hidden", State.editingHasResponses);

      if (act) {
        try {
          Utils.setLoading(true, "กำลังโหลดข้อมูลผู้ดูแลร่วมและชุดคำถาม...");
          if (!State.staffList.length) {
            await AdminActivities.loadStaffAccounts(false);
          }
          if (act.id) {
            const freshCoMap = await fetchCoAdminIdsMap([act.id]);
            if (freshCoMap !== null) {
              act.co_admin_ids = freshCoMap.get(String(act.id)) || [];
            } else {
              coAdminsLoadFailed = true;
              Utils.showToast(
                "โหลดรายชื่อผู้ดูแลร่วมล่าสุดไม่สำเร็จ (ข้ามการอัปเดตสิทธิ์ชั่วคราวเมื่อบันทึก)",
                "warning",
                5000
              );
            }
          }
          AdminActivities.renderCoAdminsCheckboxes(act);
          State.editingQuestions = await AdminActivities.fetchQuestionsForActivity(act.id);
          if (!State.editingQuestions.length && !State.editingHasResponses) {
            State.editingQuestions = cloneDefaultQuestions();
          }
        } catch (err) {
          AdminActivities.renderCoAdminsCheckboxes(act);
          Utils.showToast(`โหลดคำถามไม่สำเร็จ: ${err.message || err}`, "error");
          State.editingQuestions = [];
        } finally {
          Utils.setLoading(false);
        }
      } else {
        if (!State.staffList.length) {
          await AdminActivities.loadStaffAccounts(false);
        }
        AdminActivities.renderCoAdminsCheckboxes(null);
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
      coAdminsLoadFailed = false;
    },

    renderCoAdminsCheckboxes(act) {
      const wrap = $("edit-coadmins-container");
      if (!wrap) return;
      const ownerId = act ? act.created_by : State.user ? State.user.id : null;
      const selected = new Set(Array.isArray(act && act.co_admin_ids) ? act.co_admin_ids.map(String) : []);
      const candidates = (State.staffList || []).filter(
        (s) => s.is_active !== false && s.role !== "super_admin" && String(s.id) !== String(ownerId || "")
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
                ${selected.has(String(s.id)) ? "checked" : ""}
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
      if (infoEl) {
        infoEl.innerHTML = infoText
          ? escapeHtml(infoText)
          : 'แนะนำขนาด <strong>1280 × 720 px</strong> (สัดส่วน 16:9 แนวนอน) รองรับ JPG, PNG, WebP ระบบจะบีบอัดให้ &lt; 150 KB อัตโนมัติ';
      }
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

      container.querySelectorAll("[data-q-move]").forEach((btn) => {
        btn.addEventListener("click", () => {
          AdminActivities.syncQuestionsFromDom();
          const idx = Number(btn.getAttribute("data-idx"));
          const dir = btn.getAttribute("data-q-move");
          const target = dir === "up" ? idx - 1 : idx + 1;
          if (target < 0 || target >= State.editingQuestions.length) return;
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
      if (!sb || isSavingActivity) return;
      AdminActivities.syncQuestionsFromDom();

      const title = $("edit-title").value.trim();
      const codeInput = $("edit-code");
      const code = (codeInput ? codeInput.value.trim() : "") || generateActivityCode();
      const organizer = $("edit-organizer").value.trim();
      const eventDate = $("edit-date").value;
      const location = $("edit-location").value.trim();
      const academicYear = Number($("edit-academic-year").value || deriveThaiYears(eventDate).academicYear);
      const fiscalYear = Number($("edit-fiscal-year").value || deriveThaiYears(eventDate).fiscalYear);
      const isOpen = $("edit-is-open").checked;

      const rawTarget = $("edit-target-count").value.trim();
      let targetCount = null;
      if (rawTarget !== "") {
        const parsedTarget = Number(rawTarget);
        if (!Number.isFinite(parsedTarget) || parsedTarget < 1) {
          Utils.showToast("จำนวนกลุ่มเป้าหมายต้องเป็นตัวเลขตั้งแต่ 1 คนขึ้นไป (หรือเว้นว่างหากไม่กำหนด)", "warning", 4500);
          $("edit-target-count").focus();
          return;
        }
        targetCount = Math.floor(parsedTarget);
      }

      const openAtRaw = $("edit-open-at") ? $("edit-open-at").value : "";
      const closeAtRaw = $("edit-close-at") ? $("edit-close-at").value : "";
      const openAtIso = fromLocalDatetimeInputValue(openAtRaw);
      const closeAtIso = fromLocalDatetimeInputValue(closeAtRaw);

      if (openAtIso && closeAtIso && new Date(closeAtIso) <= new Date(openAtIso)) {
        Utils.showToast("วัน–เวลาปิดรับประเมินต้องอยู่หลังวัน–เวลาเปิดรับประเมิน", "warning", 4500);
        return;
      }

      if (!title || !organizer || !eventDate) {
        Utils.showToast("กรุณากรอกชื่อกิจกรรม หน่วยงานผู้จัด และวันที่จัดกิจกรรมให้ครบถ้วน", "warning");
        return;
      }

      const duplicateLocal = (State.adminActivities || []).find(
        (a) =>
          String(a.id) !== String(State.editingActivityId || "") &&
          getActCode(a).trim().toLowerCase() === code.toLowerCase()
      );
      if (duplicateLocal) {
        const suggested = generateActivityCode([code]);
        if (codeInput) {
          codeInput.value = suggested;
          codeInput.focus();
        }
        Utils.showToast(
          `รหัสกิจกรรม "${code}" ซ้ำกับ "${duplicateLocal.title}" ระบบเปลี่ยนเป็น "${suggested}" ให้แล้ว กดบันทึกอีกครั้งได้เลย`,
          "warning",
          6000
        );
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

      isSavingActivity = true;
      const wasEdit = Boolean(State.editingActivityId);

      try {
        Utils.setLoading(true, "กำลังบันทึกกิจกรรมและชุดคำถาม...");

        const schema = await getActivitySchema();
        const qSchema = await getQuestionSchema();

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

        const isInsert = !State.editingActivityId;
        const existingAct = State.editingActivityId
          ? (State.adminActivities || []).find((a) => String(a.id) === String(State.editingActivityId))
          : null;

        const payload = buildActivityPayload(
          schema,
          {
            title,
            code,
            organizer,
            eventDate,
            location,
            academicYear,
            fiscalYear,
            targetCount,
            isOpen,
            openAt: openAtIso,
            closeAt: closeAtIso,
            posterUrl,
            collectStudentId: $("edit-collect-student-id").checked,
            collectFaculty: $("edit-collect-faculty").checked,
            collectYearLevel: $("edit-collect-year-level").checked,
            collectGender: $("edit-collect-gender").checked,
            collectRole: $("edit-collect-role").checked,
            createdBy: State.user ? State.user.id : null
          },
          isInsert,
          existingAct
        );

        let savedActivityId = State.editingActivityId;
        let droppedCols = [];

        if (savedActivityId) {
          const res = await safeMutateRows("activities", "update", payload, savedActivityId, false);
          droppedCols = res.droppedCols;
        } else {
          const res = await safeMutateRows("activities", "insert", payload, null, true);
          droppedCols = res.droppedCols;
          savedActivityId = res.data.id;
          State.editingActivityId = savedActivityId;
        }

        // บันทึกชุดคำถามตามกติกา Safe Edit
        if (wasEdit && State.editingHasResponses) {
          for (let i = 0; i < validQuestions.length; i++) {
            const q = validQuestions[i];
            if (!q._isNew) {
              const qPatch = buildQuestionRow(qSchema, null, q, null);
              delete qPatch.section_type;
              delete qPatch.question_type;
              delete qPatch.type;
              await safeMutateRows(questionsTableName, "update", qPatch, q.id, false);
            } else {
              const qNew = buildQuestionRow(qSchema, savedActivityId, q, i + 1);
              await safeMutateRows(questionsTableName, "insert", qNew, null, false);
            }
          }
        } else {
          if (savedActivityId) {
            const { error: delQErr } = await sb
              .from(questionsTableName)
              .delete()
              .eq("activity_id", savedActivityId);
            if (delQErr) throw delQErr;
          }

          const rowsToInsert = validQuestions.map((q, idx) =>
            buildQuestionRow(qSchema, savedActivityId, q, idx + 1)
          );
          await safeMutateRows(questionsTableName, "insert", rowsToInsert, null, false);
        }

        let coAdminSyncError = null;
        let coAdminSyncSkipped = false;
        if (savedActivityId) {
          if (wasEdit && coAdminsLoadFailed) {
            coAdminSyncSkipped = true;
          } else {
            const ownerId = existingAct
              ? String(existingAct.created_by || "")
              : State.user
              ? String(State.user.id)
              : "";
            const filteredCoAdminIds = coAdminIds.filter((id) => String(id) !== ownerId);
            try {
              await syncCoAdmins(savedActivityId, filteredCoAdminIds);
              if (existingAct) existingAct.co_admin_ids = filteredCoAdminIds;
            } catch (coErr) {
              console.error("Sync co-admins error:", coErr);
              coAdminSyncError = coErr;
            }
          }
        }

        await Utils.logAudit(
          wasEdit ? "update_activity" : "create_activity",
          "activity",
          savedActivityId,
          { title, code, safe_edit: State.editingHasResponses }
        );

        const scheduleColsMissing =
          (openAtIso || closeAtIso) &&
          ((!schema.openAt && !schema.closeAt) ||
            droppedCols.some((c) => c.includes("open_at") || c.includes("close_at")));

        const generalColsMissing =
          !schema.generalJson &&
          (!schema.collectStudentId ||
            !schema.collectFaculty ||
            !schema.collectYearLevel ||
            !schema.collectGender ||
            !schema.collectRole);

        if (coAdminSyncSkipped) {
          Utils.showToast(
            "บันทึกกิจกรรมแล้ว แต่ข้ามการอัปเดตผู้ดูแลร่วมเนื่องจากโหลดข้อมูลเดิมไม่สำเร็จ กรุณาเปิดแก้ไขใหม่อีกครั้ง",
            "warning",
            6500
          );
        } else if (coAdminSyncError) {
          Utils.showToast(
            `บันทึกกิจกรรมแล้ว แต่บันทึกผู้ดูแลร่วมไม่สำเร็จ: ${coAdminSyncError.message || coAdminSyncError}`,
            "warning",
            6500
          );
        } else if (scheduleColsMissing) {
          Utils.showToast(
            "บันทึกกิจกรรมแล้ว แต่ตาราง activities ยังไม่มีคอลัมน์ open_at / close_at (กรุณารันคำสั่ง SQL เพิ่มคอลัมน์ใน Supabase)",
            "warning",
            6500
          );
        } else if (generalColsMissing) {
          Utils.showToast(
            "บันทึกกิจกรรมแล้ว แต่ตาราง activities ยังไม่มีคอลัมน์ตั้งค่าข้อมูลทั่วไป (ชั้นปี/เพศ/สถานะ) กรุณารันคำสั่ง SQL เพิ่มคอลัมน์ใน Supabase",
            "warning",
            7000
          );
        } else {
          Utils.showToast("บันทึกกิจกรรมเรียบร้อยแล้ว", "success");
        }

        AdminActivities.closeEditor();
        await AdminActivities.loadAdminActivities(false);
        if (global.CSPD.PublicApp) global.CSPD.PublicApp.loadPublicActivities(false);
      } catch (err) {
        console.error("Save activity error:", err);
        if (isDuplicateCodeError(err)) {
          const freshCode = generateActivityCode([code], true);
          if (codeInput) {
            codeInput.value = freshCode;
            codeInput.focus();
          }
          Utils.showToast(
            `รหัสกิจกรรม "${code}" ซ้ำกับข้อมูลที่มีอยู่ในฐานข้อมูล ระบบเปลี่ยนเป็น "${freshCode}" ให้แล้ว กรุณากดบันทึกอีกครั้ง`,
            "warning",
            6500
          );
        } else {
          Utils.showToast(`บันทึกกิจกรรมไม่สำเร็จ: ${err.message || err}`, "error", 5500);
        }
      } finally {
        isSavingActivity = false;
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

      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, "#ede9fe");
      bgGrad.addColorStop(0.5, "#f5d0fe");
      bgGrad.addColorStop(1, "#fce7f3");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.beginPath();
      ctx.arc(960, 140, 200, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(110, 1240, 220, 0, Math.PI * 2);
      ctx.fill();

      drawRoundedRect(ctx, 210, 74, 660, 56, 28);
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.fill();
      ctx.fillStyle = "#6d28d9";
      ctx.font = '600 24px "Noto Sans Thai", sans-serif';
      ctx.textAlign = "center";
      ctx.fillText(CONFIG.ORG_NAME, W / 2, 110);

      ctx.fillStyle = "#3b0764";
      ctx.font = '700 44px "Noto Sans Thai", sans-serif';
      ctx.fillText("แบบประเมินความพึงพอใจกิจกรรม", W / 2, 196);

      drawRoundedRect(ctx, 84, 236, W - 168, 1020, 44);
      ctx.fillStyle = "#ffffff";
      ctx.shadowColor = "rgba(124, 58, 237, 0.16)";
      ctx.shadowBlur = 32;
      ctx.shadowOffsetY = 12;
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      ctx.fillStyle = "#2e1065";
      ctx.font = '700 36px "Noto Sans Thai", sans-serif';
      const titleLines = wrapThaiText(ctx, act.title, W - 260, 3);
      let cursorY = 312;
      titleLines.forEach((line) => {
        ctx.fillText(line, W / 2, cursorY);
        cursorY += 48;
      });

      ctx.fillStyle = "#db2777";
      ctx.font = '600 25px "Noto Sans Thai", sans-serif';
      ctx.fillText(getActOrganizer(act).slice(0, 52), W / 2, cursorY + 12);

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
          color: { dark: "#3b0764", light: "#ffffff" },
          errorCorrectionLevel: "M"
        });
        ctx.drawImage(tmpCanvas, qrX, qrY, qrSize, qrSize);
      } else {
        ctx.fillStyle = "#64748b";
        ctx.font = '500 24px "Noto Sans Thai", sans-serif';
        ctx.fillText("ไม่สามารถโหลดไลบรารี QR Code ได้", W / 2, qrY + qrSize / 2);
      }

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
        if (!State.staffList.length) {
          await AdminActivities.loadStaffAccounts(false);
        }

        let res = await sb
          .from("audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(120);

        if (res.error) {
          res = await sb.from("audit_logs").select("*").limit(120);
        }
        if (res.error) throw res.error;

        auditLogsCache = res.data || [];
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

      const staffById = new Map();
      (State.staffList || []).forEach((s) => staffById.set(String(s.id), s));
      if (State.user && State.profile) {
        staffById.set(String(State.user.id), State.profile);
      }

      const resolveActor = (row) => {
        const directEmail = row.actor_email || row.user_email || row.email;
        const directName = row.actor_name || row.user_name || row.performed_by_name;
        if (directName && directEmail && directName !== directEmail) return `${directName} (${directEmail})`;
        if (directEmail) return String(directEmail);
        if (directName) return String(directName);

        const uid =
          row.user_id ||
          row.actor_id ||
          row.admin_id ||
          row.performed_by ||
          row.created_by ||
          row.staff_id ||
          row.profile_id;

        if (uid) {
          const staff = staffById.get(String(uid));
          if (staff) {
            return staff.full_name && staff.email
              ? `${staff.full_name} (${staff.email})`
              : staff.full_name || staff.email || String(uid);
          }
          return `${String(uid).slice(0, 8)}…`;
        }

        const rawDetail = row.details || row.detail || row.metadata || row.meta || row.payload || row.data;
        if (rawDetail && typeof rawDetail === "object" && rawDetail.actor_email) {
          return String(rawDetail.actor_email);
        }
        return "-";
      };

      const resolveDetails = (row) => {
        const raw =
          row.details ??
          row.detail ??
          row.metadata ??
          row.meta ??
          row.payload ??
          row.changes ??
          row.new_data ??
          row.data ??
          row.description ??
          row.note ??
          row.message;

        const parts = [];
        const tType = row.target_type || row.entity_type || row.resource_type || row.table_name;
        const tName = row.target_name || row.entity_name;
        const tId = row.target_id || row.entity_id || row.activity_id;

        if (tName) parts.push(String(tName));
        else if (tType && tId) parts.push(`${tType}: ${String(tId).slice(0, 8)}…`);
        else if (tType) parts.push(String(tType));

        let parsed = raw;
        if (typeof raw === "string") {
          const trimmed = raw.trim();
          if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
            try {
              parsed = JSON.parse(trimmed);
            } catch (_) {
              parsed = raw;
            }
          }
        }

        if (parsed && typeof parsed === "object") {
          const entries = Object.entries(parsed)
            .filter(([k, v]) => k !== "actor_email" && v !== null && v !== undefined && v !== "")
            .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
          if (entries.length) parts.push(entries.join(" | "));
        } else if (parsed !== null && parsed !== undefined && String(parsed).trim() !== "") {
          parts.push(String(parsed).trim());
        }

        return parts.length ? parts.join(" • ") : "-";
      };

      const enriched = auditLogsCache.map((row) => ({
        row,
        actor: resolveActor(row),
        action: String(row.action || row.event_type || row.event || "-"),
        detailText: resolveDetails(row),
        createdAt: row.created_at || row.timestamp || row.logged_at || ""
      }));

      const filtered = enriched.filter((item) => {
        if (!kw) return true;
        return [item.actor, item.action, item.detailText].join(" ").toLowerCase().includes(kw);
      });

      if (!filtered.length) {
        tbody.innerHTML = `<tr><td colspan="4" class="py-8 text-center text-slate-400">ไม่พบประวัติการทำงาน</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered
        .map(
          (item) => `
            <tr class="border-b border-violet-50 hover:bg-violet-50/30 text-xs sm:text-sm">
              <td class="py-2.5 px-4 text-slate-500 whitespace-nowrap">${escapeHtml(formatThaiDateTime(item.createdAt))}</td>
              <td class="py-2.5 px-4 font-medium text-slate-700">${escapeHtml(item.actor)}</td>
              <td class="py-2.5 px-4">
                <span class="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-violet-50 text-violet-700 border border-violet-200">
                  ${escapeHtml(item.action)}
                </span>
              </td>
              <td class="py-2.5 px-4 text-slate-600 max-w-md truncate" title="${escapeHtml(item.detailText)}">
                ${escapeHtml(item.detailText)}
              </td>
            </tr>
          `
        )
        .join("");
    }
  };

  global.CSPD.AdminActivities = AdminActivities;
})(window);
