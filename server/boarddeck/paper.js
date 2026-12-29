/* Examnix-Boarddeck · Board Paper Generator
 * Build a board-pattern question paper from the existing PYQ + textbook datasets,
 * brand it for an institute, and export Question Paper / Answer Key / Solutions
 * as print-ready pages (browser "Save as PDF").
 * Self-contained: reads data through window.BoardDeckApp, never mutates app state.
 */
(function () {
  'use strict';

  const PAPERS_KEY = 'boarddeck_papers_v1';
  const PROFILE_KEY = 'boarddeck_paper_profile_v1';
  const DRAFT_KEY = 'boarddeck_paper_draft_v1';
  const DPP_DRAFT_KEY = 'boarddeck_dpp_draft_v1';
  const MAX_QS = 150;
  const maxPaperQuestions = () => isNeet() ? 200 : MAX_QS;
  const PAGE_SIZE = 25;
  const MARK_CHOICES = [0.5, 1, 1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12];
  const GROUPED_SECTIONS = { mcq: 'Select and write the correct answer:', vsa: 'Answer the following:', mcq_g: 'Do as directed:' };
  const MATHJAX_SRC = 'https://cdn.jsdelivr.net/npm/mathjax@3/es5/startup.js';

  const DEFAULT_INSTRUCTIONS = [
    'All questions are compulsory.',
    'Figures to the right indicate full marks.',
    'Draw neat, labelled diagrams wherever necessary.',
    'For each MCQ, write the correct option letter along with the answer.',
    'Use of log table / calculator is allowed wherever permitted.'
  ].join('\n');
  const SSC_INSTRUCTIONS = [
    'All questions are compulsory.',
    'Use of calculator is not allowed.',
    'Figures to the right indicate full marks.',
    'Draw neat, labelled diagrams wherever necessary.',
    'For each MCQ, write the correct option letter along with the answer.'
  ].join('\n');

  // SSC History & Civics / Geography, worded as on the 2022–2026 board papers.
  // The `full` lines name question numbers, so they are only used on a paper that has every board question.
  const SST_INSTRUCTIONS = {
    'ssc-hist': {
      base: ['All questions are compulsory.', 'Figures to the right indicate full marks.', 'Write complete statements as answers to the objective questions.'].join('\n'),
      full: [
        'All questions are compulsory.',
        'Figures to the right indicate full marks.',
        'Question Nos. 1 to 5 are based on History and Question Nos. 6 to 9 are based on Political Science.',
        'It is mandatory to write a complete statement as the answer in Question No. 1 (A) and Question No. 6.',
        'In Question Nos. 2 (A) and 8 (B), write the answers in the concept map with a pen.',
        'If the answers of Question No. 1 (A), 1 (B) and Question No. 6 are repeated, only the first attempted answer will be considered.'
      ].join('\n')
    },
    'ssc-geog': {
      base: ['All questions are compulsory.', 'Figures to the right indicate full marks.', 'Draw neat diagrams and sketches wherever necessary.', 'Answers written in pencil will not be considered. Pencil / colour pencil is allowed for diagrams, sketches and map work.'].join('\n'),
      full: [
        'All questions are compulsory.',
        'Figures to the right indicate full marks.',
        'For Q. No. 4 (A) use the outline map supplied and tie it to your answer book.',
        'For Q. No. 6 use the graph paper supplied and attach it to the answer book.',
        'Use of a stencil is allowed for drawing maps.',
        'Draw neat diagrams and sketches wherever necessary.',
        'Answers written in pencil will not be considered. Pencil / colour pencil is allowed for diagrams, sketches and map work.'
      ].join('\n')
    }
  };

  const CET_INSTRUCTIONS = [
    'All questions are compulsory. Each question has exactly one correct option.',
    'Physics and Chemistry carry 1 mark per question; Mathematics carries 2 marks per question.',
    'There is no negative marking.',
    'Mark the correct option clearly. Rough work may be done on the question paper.',
    'Use of calculator or log table is not allowed.'
  ].join('\n');
  const NEET_INSTRUCTIONS = [
    'Choose the single correct option for each question.',
    'Scoring: +4 for a correct answer, -1 for an incorrect answer, and 0 for an unanswered question.',
    'Marks and answer keys are based on the selected past-paper questions.',
    'Review the answer key and worked solutions after attempting the paper.'
  ].join('\n');

  const app = () => window.BoardDeckApp;
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const toast = (m, k) => app() && app().showToast(m, k);

  /* ───────────── persistence ───────────── */
  function readJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v == null ? fallback : v; } catch (_) { return fallback; }
  }
  function questionSourceLabel(source, stream) {
    if (source === 'tb') return 'Textbook';
    const pyq = stream && stream.group === 'neet' ? 'Past-paper PYQs' : 'Board PYQs';
    return source === 'both' ? pyq + ' + Textbook' : pyq;
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (_) {
      toast('Browser storage is full. Try a smaller header/logo image.', 'err');
      return false;
    }
  }

  const PROFILE_FIELDS = ['instituteName', 'headerImg', 'logoImg', 'watermark', 'watermarkText', 'border', 'optStyle', 'wishText'];
  let profile = Object.assign({
    instituteName: '',
    headerImg: '',
    logoImg: '',
    watermark: 'none',
    watermarkText: '',
    border: true,
    optStyle: 'alpha',
    wishText: 'Wish you all the best'
  }, readJSON(PROFILE_KEY, {}));

  function todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function fmtDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
  }

  // SSC Class 10 streams are textbook-only, 40-mark, 2-hour papers.
  function isSsc() { const st = app() && app().stream; return !!(st && st.group === 'ssc'); }
  // SSC Social Studies (History & Civics, Geography): the board words every question heading differently.
  function isSst() { return !!(app() && SST_INSTRUCTIONS[app().streamId]); }
  // Swaps one of our own default instruction texts; anything the teacher wrote stays.
  function setSstInstructions(paper, full) {
    const d = SST_INSTRUCTIONS[app().streamId];
    if (d && [SSC_INSTRUCTIONS, d.base, d.full].includes(paper.instructions)) paper.instructions = full ? d.full : d.base;
  }
  // SSC stream with no board papers yet: textbook is the only question source.
  function tbOnly() { return isSsc() && !app().stream.papersCount; }
  // MHT CET streams: MCQ-only, shift-wise papers with sharded HTML.
  function isCet() { const st = app() && app().stream; return !!(st && st.group === 'mhtcet'); }
  function isNeet() { const st = app() && app().stream; return !!(st && st.group === 'neet'); }
  function cetDuration() {
    const mins = (app().stream && app().stream.examMinutes) || 90;
    return mins + ' Minutes';
  }
  function neetDuration() {
    const mins = (app().stream && app().stream.examMinutes) || 180;
    return mins + ' Minutes';
  }

  function newPaperSettings(subjTitle) {
    const ssc = isSsc();
    const cet = isCet();
    const neet = isNeet();
    return {
      testName: '',
      std: cet || neet ? '' : ssc ? 'X' : 'XII',
      subjectLabel: subjTitle || '',
      date: todayISO(),
      duration: cet ? cetDuration() : neet ? neetDuration() : ssc ? '2 Hours' : '3 Hours',
      hideDateTime: false,
      numStart: 1,
      paperSet: 1,
      shuffleOpts: false,
      groupSections: !cet && !neet,
      twoCol: false,
      density: 'normal',
      lang: 'en',
      pages: 0,
      hideMarks: false,
      remark: '',
      instructions: cet ? CET_INSTRUCTIONS : neet ? NEET_INSTRUCTIONS : isSst() ? SST_INSTRUCTIONS[app().streamId].base : ssc ? SSC_INSTRUCTIONS : DEFAULT_INSTRUCTIONS,
      secNotes: {},
      secTitles: {},
      saveOnDownload: true
    };
  }

  // One in-memory draft per stream, mirrored to localStorage so a reload keeps the selection.
  const DRAFTS = readJSON(DRAFT_KEY, {});
  const DPP_DRAFTS = readJSON(DPP_DRAFT_KEY, {});
  let S = null; // active draft
  let activeMode = 'paper';
  let draftTimer = null;
  function writeDraftStore(store, key) {
    const out = {};
    for (const k of Object.keys(store)) {
      const d = store[k];
      out[k] = { subj: d.subj, source: d.source, items: d.items, paper: d.paper, editingId: d.editingId };
    }
    writeJSON(key, out);
  }
  function persistDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      writeDraftStore(DRAFTS, DRAFT_KEY);
      writeDraftStore(DPP_DRAFTS, DPP_DRAFT_KEY);
    }, 250);
  }

  function ensureDraft(sid, mode) {
    const st = app().stream;
    const store = mode === 'dpp' ? DPP_DRAFTS : DRAFTS;
    let d = store[sid];
    if (!d || !d.ui) {
      const saved = d || {};
      const subj = saved.subj && st.subjects[saved.subj] ? saved.subj : app().subj in st.subjects ? app().subj : st.defaultSubj;
      const source = mode === 'dpp'
        ? (app().streamHasTextbook(sid) ? 'both' : 'pyq')
        : st.group === 'ssc' ? (st.papersCount ? 'both' : 'tb') : 'pyq';
      d = store[sid] = {
        sid,
        subj,
        source: saved.source || source,
        items: Array.isArray(saved.items) ? saved.items : [],
        paper: Object.assign(newPaperSettings(subjectTitle(st, subj)), saved.paper || {}),
        editingId: saved.editingId || null,
        ui: { step: 'select', openCh: null, shown: PAGE_SIZE, randomOpen: mode === 'dpp', filters: { section: 'all', year: 'all', mcqOnly: false, search: '', showSol: false } }
      };
    }
    syncPyqSecs(d.items);
    if (isSst() && d.paper.instructions === SSC_INSTRUCTIONS) setSstInstructions(d.paper, false);
    if (st.group === 'ssc' && !st.papersCount) d.source = 'tb';
    else if (!app().streamHasTextbook(sid) && d.source !== 'pyq') d.source = 'pyq';
    return d;
  }

  /* ───────────── data helpers ───────────── */
  function subjectTitle(st, subj) {
    const s = st && st.subjects[subj];
    if (!s) return '';
    return String(s.title || s.navTitle || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  }
  function sections() { return (app().stream && app().stream.sections) || []; }
  function hasSec(id) { return sections().some(s => s[0] === id); }
  function secTitle(id) { const s = sections().find(x => x[0] === id); return s ? s[1] : id; }
  function secInfo(id) {
    const t = secTitle(id);
    const lm = t.match(/^(Section\s+[A-Z]+(?:\/[A-Z]+)?)\s*:/i);
    const letter = lm ? lm[1].replace(/^section\s+/i, '').toUpperCase() : '';
    let name = t.replace(/^Section\s+[^:]+:\s*/i, '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (!name) name = t;
    return { letter, name };
  }
  function attemptHint(id) {
    const s = sections().find(x => x[0] === id);
    const m = s && String(s[2] || '').match(/Attempt any \d+(?: of \d+)?/i);
    return m ? m[0].replace(/ of \d+/i, '') : '';
  }

  let INDEX = { sid: null, tbCount: -1, map: new Map() };
  function index() {
    const sid = app().streamId;
    const tb = app().getTextbookQs(sid);
    if (INDEX.sid !== sid || INDEX.tbCount !== tb.length) {
      const map = new Map();
      for (const q of app().getStreamAllQs(app().stream)) map.set(q.uid, { q, src: 'pyq' });
      for (const q of tb) map.set(q.uid, { q, src: 'tb' });
      INDEX = { sid, tbCount: tb.length, map };
    }
    return INDEX.map;
  }
  function lookup(uid) { return index().get(uid) || null; }
  function tbLoaded() { const sid = app().streamId; return !app().streamHasTextbook(sid) || app().textbookReady(sid); }

  function textLen(html) { return String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().length; }
  let mcqMarksCache = { sid: null, v: 1 };
  function streamMcqMarks() {
    const sid = app().streamId;
    if (mcqMarksCache.sid === sid) return mcqMarksCache.v;
    const cnt = {};
    for (const q of app().getStreamAllQs(app().stream)) if (q.section_id === 'mcq' && q.marks > 0) cnt[q.marks] = (cnt[q.marks] || 0) + 1;
    let best = 1, bn = 0;
    for (const k of Object.keys(cnt)) if (cnt[k] > bn) { bn = cnt[k]; best = Number(k); }
    mcqMarksCache = { sid, v: best };
    return best;
  }
  function defaultMarks(q, src) {
    if (src === 'pyq') return q.marks > 0 ? q.marks : 1;
    if (q.is_mcq && q.options && q.options.length) return streamMcqMarks();
    const n = textLen(q.solution_html);
    if (n < 220) return 1;
    if (n < 800) return 2;
    if (n < 1600) return 3;
    return 4;
  }
  function secFor(q, src, marks) {
    if (src === 'pyq') return q.section_id;
    if (q.section_id && hasSec(q.section_id)) return q.section_id; // SSC Social Studies textbook questions carry one
    if (q.is_mcq && q.options && q.options.length && hasSec('mcq')) return 'mcq';
    const want = marks <= 1 ? 'vsa' : marks <= 2 ? 'sa2' : marks <= 3 ? 'sa3' : 'la4';
    if (hasSec(want)) return want;
    const secs = sections();
    return secs.length ? secs[secs.length - 1][0] : 'other';
  }
  // A stream may fix the marks of a section for textbook questions (e.g. SSC Science Q.4 = 5M).
  function tbItem(q) {
    let marks = defaultMarks(q, 'tb');
    const sec = secFor(q, 'tb', marks);
    const fixed = app().stream && app().stream.tbSectionMarks;
    if (q.section_id && q.marks > 0) marks = q.marks;
    else if (fixed && fixed[sec] > 0) marks = fixed[sec];
    return { marks, sec };
  }
  function makeItem(q, src) {
    if (src === 'tb') { const t = tbItem(q); return { uid: q.uid, src, marks: t.marks, sec: t.sec }; }
    const marks = defaultMarks(q, src);
    return { uid: q.uid, src, marks, sec: secFor(q, src, marks) };
  }
  function totals(items) {
    let m = 0;
    for (const it of items) m += Number(it.marks) || 0;
    return { count: items.length, marks: Math.round(m * 10) / 10 };
  }
  function fmtM(n) { return Number.isInteger(n) ? String(n) : String(n); }

  /* "Attempt any N" in a section note: only N questions are answered, so only N count for marks. */
  const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  function numWord(n) { return (LANG === 'hi' ? HI_NUM : NUM_WORDS)[n] || String(n); }

  /* ───────────── Hindi-medium papers (SSC Maths / Science) ─────────────
     Questions come from data/<stream>-hi.json (scripts/translate-hindi.py); fixed text from HI.
     LANG is the language of the paper being built: set by makeCtx() and buildDoc(). */
  const HINDI_STREAMS = ['ssc-sci', 'ssc-math'];
  let LANG = 'en';
  function hindiAllowed() { return HINDI_STREAMS.includes(app().streamId); }
  function paperLang(paper) { return paper && paper.lang === 'hi' && hindiAllowed() ? 'hi' : 'en'; }
  function hindiHint() {
    const streamId = app().streamId;
    const hasHindi = app().streamHasHindi && app().streamHasHindi(streamId);
    const status = hasHindi
      ? 'Translations are used where available; untranslated questions print in English. The paper generator warns you before export.'
      : 'No Hindi translations are registered yet. Missing translations print in English.';
    return status + ' To add translations without API credentials, run <code>python scripts/translate-hindi.py --stream '
      + streamId + ' --export 20</code>, translate the exported questions, then import the UID map with <code>--import FILE</code>.';
  }
  const HI_NUM = ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह'];
  const HI_LETTER = { A: 'अ', B: 'ब', C: 'क', D: 'ड', E: 'इ' };
  const HI = {
    'SECTION – ': 'विभाग – ',
    'Std': 'कक्षा', 'Subject': 'विषय', 'Total Marks': 'कुल अंक', 'Date': 'दिनांक', 'Time': 'समय',
    'Paper Set': 'प्रश्नपत्र संच', 'Test': 'परीक्षा', 'Answer Key': 'उत्तर कुंजी', 'Solutions': 'हल',
    'General Instructions:': 'सामान्य सूचनाएँ :',
    'Choose the correct alternative': 'सही विकल्प चुनकर लिखिए',
    'Answer the following': 'निम्नलिखित प्रश्नों के उत्तर लिखिए',
    'Solve the following': 'निम्नलिखित प्रश्न हल कीजिए',
    'Give scientific reasons': 'वैज्ञानिक कारण लिखिए',
    'Complete the following activities': 'निम्नलिखित कृतियाँ पूर्ण कीजिए',
    'Objective Answers': 'वस्तुनिष्ठ प्रश्नों के उत्तर', 'Descriptive Questions': 'वर्णनात्मक प्रश्न',
    'Q. No.': 'प्रश्न क्र.', 'Answer': 'उत्तर', 'Marks': 'अंक', 'Hint': 'संकेत',
    'Refer solution': 'हल देखिए', 'See full solution set': 'पूर्ण हल देखिए', 'Refer textbook / source': 'पाठ्यपुस्तक देखिए',
    'Answer:': 'उत्तर :', 'Solution': 'हल', 'No worked solution available for this question.': 'इस प्रश्न का हल उपलब्ध नहीं है।',
    'Wish you all the best': 'सभी को शुभकामनाएँ'
  };
  function tr(en) { return LANG === 'hi' && HI[en] != null ? HI[en] : en; }
  function letter(l) { return LANG === 'hi' ? (HI_LETTER[l] || l) : l; }
  function QL() { return LANG === 'hi' ? 'प्र.' : 'Q.'; }
  function anyText(n) { return LANG === 'hi' ? ' (कोई भी ' + numWord(n) + ')' : ' (any ' + numWord(n) + ')'; }
  // The Hindi translation of a question, or null (English paper, or not translated yet).
  function hiOf(q) { return LANG === 'hi' && app().getHindi ? app().getHindi(app().streamId, q.uid) : null; }
  const SSC_INSTRUCTIONS_HI = [
    'सभी प्रश्न अनिवार्य हैं।',
    'गणकयंत्र (कैलक्युलेटर) का उपयोग वर्जित है।',
    'दाहिनी ओर दिए गए अंक प्रश्न के पूर्ण अंक दर्शाते हैं।',
    'आवश्यकतानुसार स्वच्छ एवं नामांकित आकृतियाँ बनाइए।',
    'बहुविकल्पीय प्रश्नों के लिए सही विकल्प का अक्षर उत्तर सहित लिखिए।'
  ].join('\n');
  const SUBJECT_HI = {
    'Science & Technology Part 1': 'विज्ञान और प्रौद्योगिकी भाग 1',
    'Science & Technology Part 2': 'विज्ञान और प्रौद्योगिकी भाग 2',
    'Algebra · Mathematics Part 1': 'बीजगणित · गणित भाग 1',
    'Geometry · Mathematics Part 2': 'ज्यामिति · गणित भाग 2'
  };
  // Switching the paper language swaps the fields that still hold the other language's default.
  function swapLangDefaults(paper, lang) {
    const pairs = [['instructions', SSC_INSTRUCTIONS, SSC_INSTRUCTIONS_HI], ['duration', '2 Hours', '2 घंटे']];
    for (const [key, en, hi] of pairs) {
      if (lang === 'hi' && String(paper[key] || '').trim() === en) paper[key] = hi;
      if (lang === 'en' && String(paper[key] || '').trim() === hi) paper[key] = en;
    }
    const cur = String(paper.subjectLabel || '');
    const enKey = Object.keys(SUBJECT_HI).find(k => SUBJECT_HI[k] === cur);
    if (lang === 'hi' && SUBJECT_HI[cur]) paper.subjectLabel = SUBJECT_HI[cur];
    else if (lang === 'en' && enKey) paper.subjectLabel = enKey;
  }
  function attemptOf(note) {
    const m = String(note || '').match(/\bany\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i);
    if (!m) return 0;
    const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : NUM_WORDS.indexOf(m[1].toLowerCase());
    return n > 0 ? n : 0;
  }
  // A note that says nothing beyond "Attempt any N" (it is shown in the question line instead).
  function isOnlyAttempt(note) { return /^\s*\(?\s*(?:attempt|solve|answer)?\s*any\s+\w+(?:\s+of\s+\d+)?\s*\)?\s*\.?\s*$/i.test(String(note || '')); }
  // ms = marks of every question in the section. Counts the N highest when the note says "any N".
  function sectionMarks(ms, note) {
    let attempt = attemptOf(note);
    if (attempt >= ms.length) attempt = 0;
    const counted = attempt ? ms.slice().sort((a, b) => b - a).slice(0, attempt) : ms;
    return {
      attempt,
      count: ms.length,
      total: Math.round(counted.reduce((a, b) => a + b, 0) * 10) / 10,
      uniform: ms.length && ms.every(m => m === ms[0]) ? ms[0] : null
    };
  }
  // Marks the paper is out of: in board sections, "any N" sections count only N questions.
  function paperTotals(items, paper) {
    if (!paper || !paper.groupSections || isCet()) return totals(items);
    const known = new Set(sections().map(s => s[0]));
    const by = new Map();
    for (const it of items) {
      const k = known.has(it.sec) ? it.sec : '__other';
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(Number(it.marks) || 0);
    }
    let m = 0;
    for (const [k, ms] of by) {
      if (!hasParts(items, k)) { m += sectionMarks(ms, (paper.secNotes || {})[k]).total; continue; }
      // Split question: each part counts its own "any N".
      for (const p of ['A', 'B']) {
        const pm = items.filter(it => it.sec === k && itemPart(it) === p).map(it => Number(it.marks) || 0);
        if (pm.length) m += sectionMarks(pm, (paper.secNotes || {})[k + ':' + p]).total;
      }
    }
    return { count: items.length, marks: Math.round(m * 10) / 10 };
  }

  /* Where a section sits in the board paper, read from its title:
     "(Q.1 A · …)" is part (A) of Q.1, "(Q.2 · …)" is one question with sub-questions (i), (ii)…,
     "(Q.3–14 · …)" is numbered question by question. Titles without "Q." keep the old rule. */
  function secLayout(id) {
    const m = secTitle(id).match(/\(Q\.\s*(\d+)(?:\s*([A-Z])(?=\s*[·)]))?(\s*[–-]\s*\d+)?/);
    if (!m) return { group: !!GROUPED_SECTIONS[id], q: 0, part: '' };
    if (m[3]) return { group: false, q: +m[1], part: '' };
    return { group: true, q: +m[1], part: m[2] || '' };
  }
  /* SSC board questions split into parts (A) and (B), each with its own "any N":
     Science Q.2 (A) Give scientific reasons (any two) + (B) Answer the following (any three);
     Maths Q.2 / Q.3 (A) activities + (B) problems. `re` picks part (A) questions for "Use board pattern". */
  const ACTIVITY_RE = /activit|complete the following/i;
  const SSC_PARTS = {
    'ssc-sci': {
      sa2: { A: { title: 'Give scientific reasons', any: 2, of: 3, re: /scientific reason/i }, B: { title: 'Answer the following', any: 3, of: 5 } }
    },
    'ssc-math': {
      sa2: { A: { title: 'Complete the following activities', any: 2, of: 3, re: ACTIVITY_RE }, B: { title: 'Solve the following', any: 4, of: 5 } },
      sa3: { A: { title: 'Complete the following activities', any: 1, of: 2, re: ACTIVITY_RE }, B: { title: 'Solve the following', any: 2, of: 4 }, extra: 'sa5' }
    }
  };
  /* A section whose questions can also be sent to a separate board question (SSC Maths Q.5, 3M any one):
     extraOf('sa3') = 'sa5', homeOf('sa5') = 'sa3'. */
  function extraOf(k) { const c = partsCfg(k); return c && c.extra && hasSec(c.extra) ? c.extra : ''; }
  function homeOf(k) { const cfg = SSC_PARTS[app().streamId] || {}; return Object.keys(cfg).find(h => cfg[h].extra === k && hasSec(k)) || ''; }
  // Older drafts and saved papers keep a PYQ in the section it had then; follow the data's current section.
  function syncPyqSecs(items) {
    for (const it of items || []) {
      if (it.src !== 'pyq') continue;
      const h = lookup(it.uid);
      const sec = h && h.q.section_id;
      if (sec && sec !== it.sec && hasSec(sec)) { it.sec = sec; delete it.part; }
    }
  }
  function partsCfg(k) { return (SSC_PARTS[app().streamId] || {})[k] || null; }
  // A section can be split into (A)/(B) when it prints as one grouped question that is not itself a part.
  function canSplit(k) { if (!hasSec(k)) return false; const l = secLayout(k); return l.group && !l.part; }
  function itemPart(it) { return it.part === 'A' ? 'A' : 'B'; }
  function hasParts(items, k) { return canSplit(k) && items.some(it => it.sec === k && (it.part === 'A' || it.part === 'B')); }
  function partTitle(paper, k, p) {
    const t = ((paper.secTitles || {})[k + ':' + p] || '').trim();
    if (t) return t;
    const c = partsCfg(k);
    return c && c[p] ? c[p].title : (p === 'A' ? 'Answer the following' : 'Solve the following');
  }
  function partInstr(title, attempt) {
    return tr(String(title).replace(/[:.\s]+$/, '')) + (attempt ? anyText(attempt) : '') + ':';
  }

  /* ───────────── SSC Social Studies board wording ───────────── */
  const RW_RE = /right or wrong|true or false|correct or incorrect/i;
  const SST_HEADS = {
    'ssc-hist': {
      mcq: 'Choose the correct option from the given options and complete the sentences',
      pair: 'Identify the wrong pair in every set and rewrite',
      hmap: 'Do as directed',
      hnote: 'Write short notes',
      sa2: 'Explain the following statements with reasons',
      la4: 'Read the following passage and answer the questions',
      sa3: 'Answer the following questions in detail',
      cmcq: 'Choose the correct option from the given options and complete the statements',
      ctf: 'State whether the following statements are true or false. Give reasons for your answers',
      ccon: 'Explain the following concepts',
      cmap: 'Do as directed',
      cans: 'Answer the following questions in brief'
    },
    'ssc-geog': {
      mcq: 'Choose the correct alternative and complete the sentences',
      vsa: (qs) => qs.every(q => /odd (man|one|factor)/i.test(q.prompt_text)) ? 'Find the odd one out'
        : qs.every(q => /wrong pair/i.test(q.prompt_text)) ? 'Identify the wrong pair'
          : qs.every(q => /match the/i.test(q.prompt_text)) ? 'Match the columns' : 'Do as directed',
      one: (qs) => qs.every(q => RW_RE.test(q.prompt_text)) ? 'State whether the following sentences are right or wrong'
        : qs.some(q => RW_RE.test(q.prompt_text)) ? 'Do as directed' : 'Answer the following questions in one sentence',
      sa2: 'Write short notes',
      // Board map questions list 5 or 6 items and count any four; textbook ones have no such choice.
      gmap: (qs) => 'Mark the following on the outline map and give an index' + (qs.length && qs.every(q => q.paper_url) ? ' (any four)' : ''),
      gmap2: (qs) => 'Observe the map and answer the questions' + (qs.length && qs.every(q => q.paper_url) ? ' (any four)' : ''),
      sa3: 'Give geographical reasons',
      graph: 'Do as directed',
      la4: 'Answer the following questions in detail'
    }
  };
  function sstHead(id, qs) {
    const h = (SST_HEADS[app().streamId] || {})[id];
    return typeof h === 'function' ? h(qs) : h || '';
  }
  // The board prints the two Geography graph questions as alternatives: (i) OR (ii).
  function isOrBlock(b) { return isSst() && b.sec === 'graph' && b.attempt === 1 && b.entries.length === 2; }

  function groupInstr(id, info, lay, attempt, qs) {
    let base = sstHead(id, qs || []);
    if (base) return base + (attempt ? anyText(attempt) : '') + ':';
    if (lay.part) base = /multiple choice/i.test(info.name) ? 'Choose the correct alternative' : info.name.replace(/[:.\s]+$/, '');
    else if (GROUPED_SECTIONS[id]) base = GROUPED_SECTIONS[id].replace(/[:.\s]+$/, '');
    if (base) return tr(base) + (attempt ? anyText(attempt) : '') + ':';
    const verb = /math/i.test(app().streamId || '') ? 'Solve' : 'Answer';
    if (LANG === 'hi') {
      const act = verb === 'Solve' ? 'को हल कीजिए' : 'के उत्तर लिखिए';
      if (attempt === 1) return 'निम्नलिखित में से किसी एक प्रश्न ' + (verb === 'Solve' ? 'को हल कीजिए' : 'का उत्तर लिखिए') + ':';
      return attempt ? 'निम्नलिखित में से किन्हीं ' + numWord(attempt) + ' प्रश्नों ' + act + ':' : 'निम्नलिखित प्रश्नों ' + act + ':';
    }
    return attempt ? verb + ' any ' + numWord(attempt) + ' of the following:' : verb + ' the following:';
  }

  function yearKey(y) {
    const m = String(y || '').match(/\d{4}/);
    return (m ? parseInt(m[0], 10) : 0) * 10 + (String(y).includes('July') ? 1 : 2);
  }
  // Newest first; shift-wise papers (paper_date) by date, evening after morning.
  function qDateKey(q) { return (q.paper_date || '') + (/evening/i.test(q.year || '') ? 'b' : 'a'); }
  function cmpNewest(a, b) {
    return (yearKey(b.year) - yearKey(a.year)) || (qDateKey(b) < qDateKey(a) ? -1 : qDateKey(b) > qDateKey(a) ? 1 : 0);
  }

  function chapterPool(chId) {
    const d = S;
    const st = app().stream;
    const out = [];
    if (d.source !== 'tb') {
      const qs = (st.subjects[d.subj] ? st.subjects[d.subj].questions : []).filter(q => q.chapter_id === chId);
      qs.sort((a, b) => cmpNewest(a, b) || (app().extractQSortKey(a.q_num) < app().extractQSortKey(b.q_num) ? -1 : 1));
      for (const q of qs) { const marks = defaultMarks(q, 'pyq'); out.push({ q, src: 'pyq', marks, sec: secFor(q, 'pyq', marks) }); }
    }
    if (d.source !== 'pyq') {
      for (const q of app().getTextbookQs(app().streamId).filter(x => x.chapter_id === chId)) {
        const t = tbItem(q);
        out.push({ q, src: 'tb', marks: t.marks, sec: t.sec });
      }
    }
    // Group by paper section (MCQ → VSA → SA → LA) so PYQs and textbook questions mix per type.
    const order = sections().map(s => s[0]);
    const rank = (k) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
    return out.map((e, i) => ({ e, i })).sort((a, b) => (rank(a.e.sec) - rank(b.e.sec)) || (a.i - b.i)).map(x => x.e);
  }

  function filteredPool(chId) {
    const f = S.ui.filters;
    let list = chapterPool(chId);
    if (f.section !== 'all') list = list.filter(e => e.sec === f.section);
    if (f.year !== 'all') list = list.filter(e => e.src === 'pyq' && e.q.year === f.year);
    if (f.mcqOnly) list = list.filter(e => e.q.is_mcq && e.q.options && e.q.options.length);
    const s = f.search.trim().toLowerCase();
    if (s) {
      list = list.filter(e => (e.q.prompt_text || '').toLowerCase().includes(s) ||
        (e.q.year || '').toLowerCase().includes(s) || (e.q.exercise || '').toLowerCase().includes(s) ||
        (e.q.options || []).some(o => String(o).toLowerCase().includes(s)));
    }
    return list;
  }

  function isSelected(uid) { return S.items.some(it => it.uid === uid); }

  /* ───────────── seeded shuffle (paper sets) ───────────── */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffled(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function strHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  function toRoman(n) {
    const t = [[10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let out = '';
    if (n >= 40) return String(n);
    for (const [v, r] of t) while (n >= v) { out += r; n -= v; }
    return out;
  }
  function optLabel(i, style) { return style === 'num' ? '(' + (i + 1) + ')' : '(' + String.fromCharCode(65 + i) + ')'; }

  /* Resolve items → ordered blocks with numbering, shuffles and answer mapping. */
  function resolvePaper(items, paper) {
    const secOrder = sections().map(s => s[0]);
    const set = Math.max(1, Math.min(4, parseInt(paper.paperSet, 10) || 1));
    const rand = rng(strHash(items.map(i => i.uid).join('|')) + set * 7919);
    const entries = [];
    let missing = 0;
    for (const it of items) {
      const hit = lookup(it.uid);
      if (!hit) { missing++; continue; }
      const q = hit.q;
      const hasOpts = !!(q.is_mcq && q.options && q.options.length);
      let perm = hasOpts ? q.options.map((_, i) => i) : [];
      if (hasOpts && set > 1 && paper.shuffleOpts) perm = shuffled(perm, rand);
      // "True / False" is asked in the heading of these questions, never printed as options.
      const noOpts = hasOpts && isSst() && q.options.every(o => /^\s*(right|wrong|true|false|correct|incorrect)\s*$/i.test(o));
      entries.push({ q, it, hasOpts, noOpts, perm, correct: hasOpts && q.correct_idx >= 0 ? perm.indexOf(q.correct_idx) : -1 });
    }
    const bySec = new Map();
    for (const e of entries) {
      const k = secOrder.includes(e.it.sec) ? e.it.sec : '__other';
      if (!bySec.has(k)) bySec.set(k, []);
      bySec.get(k).push(e);
    }
    const order = secOrder.filter(k => bySec.has(k));
    if (bySec.has('__other')) order.push('__other');

    const blocks = [];
    let qno = Math.max(1, parseInt(paper.numStart, 10) || 1);
    if (paper.groupSections && !isCet()) {
      let lastQ = null; // board question number the previous grouped block belonged to
      for (const k of order) {
        let list = bySec.get(k);
        if (set > 1) list = shuffled(list, rand);
        const info = k === '__other' ? { letter: '', name: 'Other Questions' } : secInfo(k);
        const lay = k === '__other' ? { group: false, q: 0, part: '' } : secLayout(k);
        // A section split by the teacher into (A)/(B) becomes one block per part under one Q number.
        const split = k !== '__other' && hasParts(entries.map(e => e.it), k);
        const groups = split
          ? [['A', list.filter(e => itemPart(e.it) === 'A')], ['B', list.filter(e => itemPart(e.it) === 'B')]].filter(g => g[1].length)
          : [[lay.part, list]];
        groups.forEach(([part, sub], gi) => {
          const note = (paper.secNotes && paper.secNotes[split ? k + ':' + part : k]) || '';
          const sm = sectionMarks(sub.map(e => Number(e.it.marks) || 0), note);
          const block = {
            sec: k, letter: info.letter, name: info.name, grouped: lay.group, note, entries: [],
            attempt: sm.attempt, count: sm.count, total: sm.total, uniform: sm.uniform
          };
          if (lay.group) {
            if (split && gi > 0) { block.qno = blocks[blocks.length - 1].qno; block.cont = true; }
            // Part (B) of the same board question (e.g. SSC Q.1 A / Q.1 B) shares its number.
            else if (lay.part && lastQ && lastQ.src === lay.q && lastQ.part !== lay.part) { block.qno = lastQ.qno; block.cont = true; }
            else block.qno = qno++;
            block.part = part;
            lastQ = split ? null : { src: lay.q, qno: block.qno, part: lay.part };
            block.instr = split ? partInstr(partTitle(paper, k, part), sm.attempt) : groupInstr(k, info, lay, sm.attempt, sub.map(e => e.q));
            // The "any N" is already in the question line; show any other note text after it.
            block.note = sm.attempt && isOnlyAttempt(note) ? '' : note;
            sub.forEach((e, i) => block.entries.push(Object.assign({}, e, { label: '(' + toRoman(i + 1) + ')' })));
          } else {
            lastQ = null;
            sub.forEach(e => { const n = qno++; block.entries.push(Object.assign({}, e, { label: QL() + n, ref: QL() + n })); });
          }
          blocks.push(block);
        });
      }
      // A part letter only makes sense when the question has more than one part.
      for (const b of blocks) if (b.part && !blocks.some(o => o !== b && o.grouped && o.qno === b.qno)) b.part = '';
      for (const b of blocks) {
        if (b.grouped) b.entries.forEach(e => { e.ref = QL() + b.qno + (b.part ? ' (' + letter(b.part) + ')' : '') + ' ' + e.label; });
      }
    } else {
      let list = [];
      for (const k of order) list = list.concat(bySec.get(k));
      if (set > 1) list = shuffled(list, rand);
      const block = { sec: 'all', letter: '', name: '', grouped: false, note: '', entries: [] };
      list.forEach(e => { const n = qno++; block.entries.push(Object.assign({}, e, { label: n + '.', ref: QL() + n })); });
      blocks.push(block);
    }
    const t = paperTotals(entries.map(e => e.it), paper);
    return { blocks, count: t.count, marks: t.marks, missing, set };
  }

  /* ───────────── printable document ───────────── */
  function cleanHtml(html) {
    return String(html || '')
      .replace(/\sloading=("|')lazy\1/gi, ' loading="eager"')
      .replace(/<script[\s\S]*?<\/script>/gi, '');
  }
  // About half the scraped questions wrap their instruction line in <strong> and half don't, so
  // some questions printed bold and others not. Board papers print question text in normal weight:
  // drop bold that covers a whole line at the start of a paragraph. Bold inside a sentence
  // ("[Given: …]") and in tables stays.
  function unboldLines(html) {
    return html.replace(/<(p|li)([^>]*)>\s*<(strong|b)>((?:(?!<\/?(?:strong|b)\b)[\s\S])*?)<\/\3>(?=\s*(?::\s*)?(?:<br\s*\/?>|<\/\1>|<p\b|<ul\b|<ol\b))/gi, '<$1$2>$4');
  }
  // Inside a grouped MCQ question the heading already says "Choose the correct alternative".
  const REDUNDANT_MCQ = /^(\s*<div[^>]*>)?\s*<p[^>]*>\s*(?:(?:choose|select)\s+(?:and\s+write\s+)?the\s+correct\s+(?:option|alternative|answer)|सही\s+विकल्प\s+चुन)[^<]{0,60}<\/p>/i;
  /* Social Studies questions repeat their heading ("Explain the statement with its reasons. …").
     Inside a grouped question the heading already says it, so drop that sentence. */
  const SST_LEAD = new RegExp('^\\s*(?:' + [
    '(?:explain|write) (?:the )?(?:following|given)?\\s*(?:statements?|sentences?|concepts?)?(?: with (?:an? |its |their |the )?reasons?)?(?=\\s*[.:\\n])',
    'explain (?:the )?(?:following|given)?\\s*(?:statements?|sentences?)?\\s*with (?:an? |its |their |the )?reasons?',
    '(?:state|explain) whether (?:the )?(?:following )?(?:statements?|sentences?|it)?\\s*(?:is|are)?\\s*(?:right or wrong|true or false)(?: with reasons?)?',
    '(?:is|are) (?:this|the following|these) sentences? right or wrong\\s*\\?',
    '(?:the )?sentences? (?:is|are) right or wrong\\s*\\?',
    '(?:rewrite|correct) the wrong (?:ones?|sentences?)',
    'give (?:an? |the )?reasons?(?: for your answers?)?(?=\\s*[.:])',
    '(?:give|write) (?:an? |the )?geographical reasons?(?: for the following)?',
    'write (?:an? )?(?:short )?notes?(?: on)?',
    '(?:identify|find)(?: and write)? the (?:wrong|incorrect) pair(?: in (?:the following|every)(?: sets?)?)?(?:,? correct it,?)?(?: and (?:re)?write(?: it| the correct one)?)?',
    '(?:find|identify|choose)(?: the)? odd (?:man|one|factor) out',
    'answer the following(?: questions?)? in (?:one sentence|25-30 words)'
  ].join('|') + ')\\s*[.:\\-–]*\\s*', 'i');
  function sstCore(text) {
    let t = String(text || '');
    for (let i = 0; i < 3; i++) { const n = t.replace(SST_LEAD, ''); if (n === t || n.trim().length < 3) break; t = n; }
    return t;
  }
  // Same on the question's HTML: removes the lead-in's characters from its text nodes, keeps the rest.
  function dropSstLead(html) {
    const box = document.createElement('div');
    box.innerHTML = html;
    const full = box.textContent.replace(/\u00a0/g, ' ');
    const core = sstCore(full);
    let cut = full.length - core.length;
    if (cut <= 0 || (!core.trim() && !box.querySelector('img,table'))) return html;
    const walk = document.createTreeWalker(box, 4 /* text nodes */);
    const nodes = [];
    while (walk.nextNode()) nodes.push(walk.currentNode);
    for (const n of nodes) {
      const k = Math.min(cut, n.data.length);
      n.data = n.data.slice(k);
      cut -= k;
      if (!cut) break;
    }
    box.querySelectorAll('p,strong,b,em,i,span').forEach(el => { if (!el.textContent.trim() && !el.querySelector('img,table')) el.remove(); });
    return box.innerHTML;
  }
  function promptHtml(q, inGroup) {
    const hi = hiOf(q);
    let h = cleanHtml(hi && hi.p ? hi.p : q.prompt_html);
    if (!h) return '<p>' + esc(q.prompt_text) + '</p>';
    h = unboldLines(h);
    if (inGroup) {
      const cut = h.replace(REDUNDANT_MCQ, '$1');
      if (textLen(cut)) h = cut;
      if (isSst()) h = dropSstLead(h);
    }
    return h;
  }
  function optionBody(q, i) {
    const hi = hiOf(q);
    const html = !!(q.options_html && q.options_html[i]);
    if (hi && hi.o && hi.o[i] != null) return html ? cleanHtml(hi.o[i]) : esc(hi.o[i]);
    return html ? cleanHtml(q.options_html[i]) : esc(q.options[i]);
  }
  function solutionHtml(q) { const hi = hiOf(q); return hi && hi.s ? hi.s : q.solution_html; }

  // narrow = the question sits in one column of a 2-column paper, so options get less room.
  function optionsHtml(e, style, markCorrect, narrow) {
    if (!e.hasOpts || e.noOpts) return '';
    const q = e.q;
    const lens = e.perm.map(i => textLen(q.options_html && q.options_html[i] ? q.options_html[i] : q.options[i]));
    const maxLen = Math.max.apply(null, lens.concat([0]));
    const cols = narrow ? (maxLen <= 16 ? 2 : 1) : (maxLen <= 18 ? 4 : maxLen <= 48 ? 2 : 1);
    return '<div class="opts c' + cols + '">' + e.perm.map((orig, j) =>
      '<div class="opt' + (markCorrect && j === e.correct ? ' ok' : '') + '"><b>' + optLabel(j, style) + '</b> <span>' + optionBody(q, orig) + '</span></div>'
    ).join('') + '</div>';
  }

  function marksTag(m, hide) { return hide ? '' : '<div class="qm">[' + esc(fmtM(Number(m) || 0)) + ']</div>'; }

  function headerHtml(ctx, kindLabel) {
    const p = ctx.paper, pr = ctx.profile, r = ctx.resolved;
    const left = [
      !isCet() && p.std ? '<div><b>' + tr('Std') + ' :</b> ' + esc(p.std) + '</div>' : '',
      '<div><b>' + tr('Subject') + ' :</b> ' + esc(p.subjectLabel || ctx.subject) + '</div>',
      (ctx.kind === 'qp' && p.hideMarks) ? '' : '<div><b>' + tr('Total Marks') + ' :</b> ' + esc(fmtM(r.marks)) + '</div>'
    ].join('');
    const right = p.hideDateTime ? '' : [
      p.date ? '<div><b>' + tr('Date') + ' :</b> ' + esc(fmtDate(p.date)) + '</div>' : '',
      p.duration ? '<div><b>' + tr('Time') + ' :</b> ' + esc(p.duration) + '</div>' : ''
    ].join('');
    const setTag = r.set > 1 || ctx.paper.paperSet > 1 ? '<div class="set">' + tr('Paper Set') + ' : ' + String.fromCharCode(64 + r.set) + '</div>' : '';
    return (pr.headerImg ? '<div class="hdr-img"><img src="' + pr.headerImg + '" alt=""></div>' : '') +
      (pr.instituteName ? '<div class="inst">' + esc(pr.instituteName) + '</div>' : '') +
      '<div class="meta"><div class="l">' + left + '</div><div class="c"><div class="tname">' + esc(p.testName || tr('Test')) + '</div>' +
      (kindLabel ? '<div class="kind">' + esc(kindLabel) + '</div>' : '') + setTag + '</div><div class="r">' + right + '</div></div><hr class="rule">';
  }

  function dppHeaderHtml(ctx, kindLabel) {
    const p = ctx.paper, pr = ctx.profile;
    const subject = [p.subjectLabel || ctx.subject, !isCet() && !isNeet() && p.std ? 'Class ' + p.std : ''].filter(Boolean).join(' · ');
    return (pr.headerImg ? '<div class="hdr-img"><img src="' + pr.headerImg + '" alt=""></div>' : '') +
      '<div class="dpp-heading"><div class="dpp-title">' + esc(p.testName || tr('Daily Practice Paper')) + '</div>' +
      '<div class="dpp-subject">' + esc(subject) + '</div>' +
      (pr.instituteName ? '<div class="dpp-byline">' + esc(pr.instituteName) + '</div>' : '') +
      (kindLabel ? '<div class="dpp-kind">' + esc(kindLabel) + '</div>' : '') + '</div><hr class="rule">';
  }

  /* Each body returns { head, flow }. head goes under the paper header on page 1; flow is a flat
     list of blocks that paginate() places on A4 pages. data-span = full width in 2-column mode,
     data-keep = keep with the next block. */
  function qpBody(ctx) {
    const p = ctx.paper, style = ctx.profile.optStyle, r = ctx.resolved, narrow = !!p.twoCol;
    let head = '';
    const ins = String(p.instructions || '').split('\n').map(s => s.trim()).filter(Boolean);
    if (ins.length) head += '<div class="instr"><b>' + tr('General Instructions:') + '</b><ol>' + ins.map(s => '<li>' + esc(s) + '</li>').join('') + '</ol></div>';
    if (p.remark && p.remark.trim()) head += '<div class="remark">' + esc(p.remark.trim()).replace(/\n/g, '<br>') + '</div>';
    let html = '';
    let lastLetter = null;
    for (const b of r.blocks) {
      if (b.letter && b.letter !== lastLetter) { html += '<div class="sec-h" data-span="1" data-keep="next">' + tr('SECTION – ') + esc(letter(b.letter)) + '</div>'; lastLetter = b.letter; }
      if (b.grouped) {
        const n = b.attempt || b.entries.length;
        const mk = p.hideMarks ? '' : (b.uniform != null ? '[' + n + ' × ' + fmtM(b.uniform) + ' = ' + fmtM(b.total) + ']' : '[' + fmtM(b.total) + ']');
        // Part (B) of a question keeps the "Q.1" column empty so its text lines up under part (A).
        const gq = '<span class="gq"' + (b.cont ? ' style="visibility:hidden"' : '') + '>' + QL() + b.qno + '</span>';
        html += '<div class="grp-h" data-keep="next">' + gq + '<span class="gt">' + (b.part ? '(' + esc(letter(b.part)) + ') ' : '') + esc(b.instr) + (b.note ? ' <i>(' + esc(b.note) + ')</i>' : '') + '</span><span class="gm">' + mk + '</span></div>';
        for (const e of b.entries) {
          if (e !== b.entries[0] && isOrBlock(b)) html += '<div class="or" data-keep="next">OR</div>';
          html += '<div class="q sub"><div class="qn">' + e.label + '</div><div class="qb">' + promptHtml(e.q, true) + optionsHtml(e, style, false, narrow) + '</div>' + marksTag(e.it.marks, true) + '</div>';
        }
      } else {
        if (b.name) html += '<div class="grp-h plain" data-keep="next"><span class="gt">' + esc(b.name) + (b.note ? ' <i>(' + esc(b.note) + ')</i>' : '') + '</span>' + (p.hideMarks ? '' : '<span class="gm">[' + fmtM(b.total) + ']</span>') + '</div>';
        for (const e of b.entries) {
          html += '<div class="q"><div class="qn">' + e.label + '</div><div class="qb">' + promptHtml(e.q) + optionsHtml(e, style, false, narrow) + '</div>' + marksTag(e.it.marks, p.hideMarks) + '</div>';
        }
      }
    }
    if (ctx.profile.wishText && ctx.profile.wishText.trim()) html += '<div class="wish" data-span="1">*** ' + esc(tr(ctx.profile.wishText.trim())) + ' ***</div>';
    return { head, flow: html };
  }

  function dppBody(ctx) {
    const style = ctx.profile.optStyle;
    let html = '';
    let qno = Math.max(1, parseInt(ctx.paper.numStart, 10) || 1);
    for (const b of ctx.resolved.blocks) for (const e of b.entries) {
      html += '<div class="q dpp-q"><div class="qn">Q' + qno++ + '</div><div class="qb">' +
        promptHtml(e.q) + optionsHtml(Object.assign({}, e, { noOpts: false }), style, false, true) + '</div></div>';
    }
    return { head: '', flow: html };
  }

  function keyBody(ctx) {
    const style = ctx.profile.optStyle;
    const rows = [];
    for (const b of ctx.resolved.blocks) for (const e of b.entries) rows.push(e !== b.entries[0] && isOrBlock(b) ? Object.assign({}, e, { ref: 'OR ' + e.ref }) : e);
    const mcq = rows.filter(e => e.hasOpts);
    const desc = rows.filter(e => !e.hasOpts);
    let html = '';
    if (mcq.length) {
      html += '<div class="grp-h plain" data-keep="next"><span class="gt">' + tr('Objective Answers') + '</span></div><table class="key"><colgroup><col style="width:12%"><col style="width:38%"><col style="width:12%"><col style="width:38%"></colgroup><thead><tr><th>' + tr('Q. No.') + '</th><th>' + tr('Answer') + '</th><th>' + tr('Q. No.') + '</th><th>' + tr('Answer') + '</th></tr></thead><tbody>';
      const cell = (e) => {
        if (!e) return '<td></td><td></td>';
        const ans = e.correct >= 0 ? (e.noOpts ? '' : '<b>' + optLabel(e.correct, style) + '</b> ') + optionBody(e.q, e.perm[e.correct]) : '<i>' + tr('Refer solution') + '</i>';
        return '<td class="kq">' + esc(e.ref) + '</td><td>' + ans + '</td>';
      };
      for (let i = 0; i < mcq.length; i += 2) html += '<tr>' + cell(mcq[i]) + cell(mcq[i + 1]) + '</tr>';
      html += '</tbody></table>';
    }
    if (desc.length) {
      html += '<div class="grp-h plain" data-keep="next"><span class="gt">' + tr('Descriptive Questions') + '</span></div><table class="key"><colgroup><col style="width:15%"><col style="width:15%"><col style="width:70%"></colgroup><thead><tr><th>' + tr('Q. No.') + '</th><th>' + tr('Marks') + '</th><th>' + tr('Hint') + '</th></tr></thead><tbody>';
      for (const e of desc) {
        const hint = textLen(e.q.solution_html) ? tr('See full solution set') : tr('Refer textbook / source');
        html += '<tr><td class="kq">' + esc(e.ref) + '</td><td>' + esc(fmtM(Number(e.it.marks) || 0)) + '</td><td>' + hint + '</td></tr>';
      }
      html += '</tbody></table>';
    }
    return { head: '', flow: html };
  }

  function solBody(ctx) {
    const style = ctx.profile.optStyle;
    let html = '';
    let lastLetter = null;
    for (const b of ctx.resolved.blocks) {
      if (b.letter && b.letter !== lastLetter) { html += '<div class="sec-h" data-span="1" data-keep="next">' + tr('SECTION – ') + esc(letter(b.letter)) + '</div>'; lastLetter = b.letter; }
      if (b.name) html += '<div class="grp-h plain" data-keep="next"><span class="gt">' + esc(b.grouped ? QL() + b.qno + (b.part ? ' (' + letter(b.part) + ')' : '') + ' ' + (LANG === 'hi' || isSst() ? b.instr : b.name) : b.name) + '</span></div>';
      for (const e of b.entries) {
        if (e !== b.entries[0] && isOrBlock(b)) html += '<div class="or" data-keep="next">OR</div>';
        const ans = e.hasOpts && e.correct >= 0
          ? '<div class="ans"><b>' + tr('Answer:') + '</b> ' + (e.noOpts ? '' : optLabel(e.correct, style) + ' ') + optionBody(e.q, e.perm[e.correct]) + '</div>' : '';
        const sol = solutionHtml(e.q) ? cleanHtml(solutionHtml(e.q)) : '<p><i>' + tr('No worked solution available for this question.') + '</i></p>';
        html += '<div class="q sol"><div class="qn">' + esc(b.grouped ? e.label : e.label) + '</div><div class="qb">' + promptHtml(e.q) + optionsHtml(e, style, true) + ans +
          '<div class="solbox"><div class="sl">' + tr('Solution') + '</div>' + sol + '</div></div>' + marksTag(e.it.marks, false) + '</div>';
      }
    }
    return { head: '', flow: html };
  }

  // Text size, line height, question gap, max diagram height and page padding for each density.
  // --k is the shrink factor that "Fit to pages" lowers step by step.
  const DENSITY = { normal: 11.5, compact: 10.5, tight: 9.5 };
  const DOC_CSS = `
@page { size: A4 portrait; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #dfe3ea; }
body { --fs: 11.5pt; --lh: 1.42; --qg: 2.6mm; --ih: 70mm; --pm: 9mm; --k: 1;
  font-family: "Times New Roman", Times, "Noto Serif", Georgia, serif; color: #000; font-size: calc(var(--fs) * var(--k)); line-height: var(--lh);
  -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body.lang-hi { font-family: "Times New Roman", Times, "Noto Serif Devanagari", "Nirmala UI", Mangal, serif; line-height: calc(var(--lh) + .08); }
body.dens-compact { --fs: 10.5pt; --lh: 1.3; --qg: 1.8mm; --ih: 50mm; --pm: 7mm; }
body.dens-tight { --fs: 9.5pt; --lh: 1.22; --qg: 1.2mm; --ih: 38mm; --pm: 6mm; }
.bar { position: sticky; top: 0; z-index: 5; display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; padding: 10px 14px; background: #12141a; color: #f3f5f8; font: 500 13px/1.3 system-ui, sans-serif; }
.bar button { font: 600 13px system-ui, sans-serif; border: 0; border-radius: 999px; padding: 9px 16px; cursor: pointer; background: #d4ff00; color: #07080a; }
.bar button.ghost { background: transparent; color: #f3f5f8; border: 1px solid rgba(255,255,255,.25); }
.bar .tip { color: #a8b0bf; font-size: 12px; }
.page { position: relative; width: 210mm; height: 296.5mm; margin: 14px auto; padding: var(--pm); background: #fff; box-shadow: 0 6px 30px rgba(0,0,0,.18); overflow: hidden; break-after: page; page-break-after: always; }
.page:last-child { break-after: auto; page-break-after: auto; }
.pin { position: relative; z-index: 1; height: 100%; }
.page.bordered .pin { border: 1.3px solid #000; padding: 3mm 4mm; }
.pc { height: 100%; overflow: hidden; }
.page.mz { position: absolute; left: -400mm; top: 0; margin: 0; visibility: hidden; }
#src { position: absolute; left: -400mm; top: 0; width: 180mm; visibility: hidden; }
body.nopag #src { position: static; visibility: visible; width: auto; max-width: 200mm; margin: 14px auto; padding: 8mm; background: #fff; }
.wm { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; opacity: .08; }
.wm img { max-width: 62%; max-height: 62%; }
.wm span { font: 700 64pt/1 Arial, sans-serif; transform: rotate(-32deg); white-space: nowrap; color: #000; }
.hdrblk { display: flow-root; }
.hdr-img { text-align: center; margin-bottom: 2mm; }
.hdr-img img { max-width: 100%; max-height: 42mm; object-fit: contain; }
.inst { text-align: center; font-size: 1.65em; font-weight: 700; letter-spacing: .2px; margin: 1mm 0 2mm; line-height: 1.2; }
.meta { display: grid; grid-template-columns: 1fr auto 1fr; gap: 4mm; align-items: end; font-size: .92em; }
.meta .c { text-align: center; }
.meta .r { text-align: right; }
.tname { font-size: 1.22em; font-weight: 700; }
.kind { font-size: 1.05em; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; margin-top: 1mm; }
.set { font-size: .95em; margin-top: .5mm; }
hr.rule { border: 0; border-top: 1.4px solid #000; margin: 2mm 0 2.5mm; }
.dpp-heading { text-align: center; }
.dpp-title { background: #e3e8ec; border-top: 1px solid #8798a4; border-bottom: 1px solid #8798a4; padding: 1.3mm 2mm; font-size: 1.55em; font-weight: 700; line-height: 1.2; }
.dpp-subject, .dpp-byline { margin-top: 1mm; font-size: .96em; font-weight: 700; line-height: 1.2; }
.dpp-kind { margin-top: 1mm; font-size: .86em; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }
.doc-dpp hr.rule { border-top-color: #8798a4; margin: 2mm 0 3mm; }
.doc-dpp .col.r { border-left-color: #8e969b; }
.doc-dpp .q.dpp-q { grid-template-columns: 2.7em minmax(0, 1fr); gap: 1.2mm; padding-bottom: 3mm; }
.doc-dpp .q.dpp-q .qn { white-space: nowrap; }
.instr { font-size: .92em; margin-bottom: 2mm; }
.instr ol { margin: .5mm 0 0; padding-left: 7mm; }
.remark { border: 1px dashed #555; padding: 1.5mm 3mm; font-size: .92em; margin-bottom: 2mm; }
.blk { margin: 0 !important; }
.sec-h, .wish, .or, .glue, .kwrap, .solp { display: flow-root; }
.band { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.col { min-width: 0; }
.col.l { padding-right: 3mm; }
.col.r { padding-left: 3mm; border-left: .6px solid #777; }
.sec-h { text-align: center; font-weight: 700; font-size: 1.05em; letter-spacing: .5px; padding: calc(2.4mm * var(--k)) 0 calc(1.4mm * var(--k)); }
.grp-h { display: grid; grid-template-columns: auto 1fr auto; gap: 2mm; font-weight: 700; padding: calc(1.2mm * var(--k)) 0 calc(1mm * var(--k)); }
.grp-h.plain { grid-template-columns: 1fr auto; }
.grp-h.plain .gt { text-decoration: underline; }
.grp-h i { font-weight: 400; }
.or { text-align: center; font-weight: 700; padding: calc(.6mm * var(--k)) 0 calc(1.2mm * var(--k)); }
.gm, .qm { white-space: nowrap; font-weight: 700; }
.q { display: grid; grid-template-columns: 2.5em minmax(0, 1fr) auto; gap: 1.2mm; padding-bottom: calc(var(--qg) * var(--k)); }
.q.sub { grid-template-columns: 2.1em minmax(0, 1fr); padding-left: 1.2em; }
.cols2 .col .q.sub { padding-left: .6em; }
.q.sol { padding-bottom: calc(1mm * var(--k)); }
.q.qsplit, .q.qc:not(.qend) { padding-bottom: 0; }
.q.qsplit .qb p:last-child, .q.qc:not(.qend) .qb p:last-child { margin-bottom: .25em; }
.qb ol.qlc, .qb ul.qlc { margin-top: 0; }
.qb ol.qlo, .qb ul.qlo { margin-bottom: 0; }
.qn { font-weight: 700; }
.qb { min-width: 0; overflow-wrap: break-word; }
.qb p { margin: 0 0 .25em; }
.qb p:last-child { margin-bottom: 0; }
.qb img { max-width: 100%; max-height: calc(var(--ih) * var(--k) * var(--k)); width: auto; height: auto; object-fit: contain; vertical-align: middle; }
.qb table { border-collapse: collapse; margin: 1mm 0; max-width: 100%; font-size: .95em; }
.qb th, .qb td { border: .7px solid #444; padding: .6mm 1.5mm; vertical-align: top; }
.qb pre { white-space: pre-wrap; font: .83em/1.35 "Courier New", monospace; margin: 1mm 0; }
.opts { display: grid; gap: .4mm 4mm; margin-top: .6mm; }
.opts.c4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.opts.c2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.opts.c1 { grid-template-columns: minmax(0, 1fr); }
.opt { display: flex; gap: 1.5mm; min-width: 0; }
.opt span { min-width: 0; overflow-wrap: break-word; }
.opt span p { display: inline; margin: 0; }
.opt.ok b { text-decoration: underline; }
.ans { margin-top: 1mm; }
.solbox { margin-top: 1.5mm; padding: 1.5mm 3mm; border-left: 2px solid #000; background: #f6f6f6; font-size: .92em; overflow-wrap: break-word; }
.solbox p { margin: 0 0 .25em; }
.solbox img { max-width: 100%; max-height: calc(var(--ih) * var(--k)); height: auto; }
.solbox .sl { font-weight: 700; font-size: .9em; text-transform: uppercase; letter-spacing: .5px; margin-bottom: .5mm; }
.solp { padding-left: calc(2.5em + 1.2mm); }
.solp .solbox { margin: 0; padding: .3mm 3mm; }
.solp .solbox.first { padding-top: 1.5mm; }
.solp .solbox.last { padding-bottom: 1.5mm; }
.solp.last { padding-bottom: calc(3mm * var(--k)); }
table.key { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: .92em; }
table.key th, table.key td { border: .7px solid #444; padding: 1mm 2mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
table.key.krow td { border-top: 0; }
table.key th { background: #eee; }
table.key td p { display: inline; margin: 0; }
.kwrap.kend { padding-bottom: 4mm; }
.kq { white-space: nowrap; font-weight: 700; }
.wish { text-align: center; font-style: italic; font-weight: 700; padding-top: calc(4mm * var(--k)); }
mjx-container { overflow: visible !important; }
mjx-container svg { fill: currentColor; stroke: currentColor; stroke-width: 0; }
mjx-container[display="true"] { display: block; text-align: center; margin: .6mm 0 !important; }
body.preview { background: #e9ecf1; }
body.preview .page { margin: 0 auto 12px; }
@media print {
  html, body { background: #fff; }
  .bar, .mz, #src { display: none !important; }
  body.nopag #src { display: block !important; }
  .page { margin: 0; box-shadow: none; }
}`;

  /* Runs inside the printed document (inlined with toString, so it must not use outside variables
     or the text "</"). It moves the blocks from #src onto fixed A4 pages: in 2-column mode each
     run of questions between section headings becomes balanced column "bands". With cfg.pages set,
     it shrinks text, gaps and diagrams (--k) until the paper fits that many pages. */
  function paginate(cfg) {
    var d = document, body = d.body;
    var pagesEl = d.getElementById('pages'), src = d.getElementById('src');
    var flow = src.querySelector('.flow'), hdr = src.querySelector('.hdrblk');
    var gc = d.getElementById('MJX-SVG-global-cache');
    if (gc && src.contains(gc)) body.appendChild(gc);
    function el(tag, cls) { var e = d.createElement(tag); if (cls) e.className = cls; return e; }
    function rh(e) { return e.getBoundingClientRect().height; }

    // Long questions are cut at paragraph / list-item boundaries so they can continue on the next
    // page, instead of moving whole to a new page and leaving the bottom of this one empty.
    var BLOCK = /^(P|DIV|OL|UL|TABLE|PRE|BLOCKQUOTE|H[1-6]|FIGURE|CENTER|DL|HR|IMG|MJX-CONTAINER)$/;
    function isBlock(n) {
      if (n.nodeType !== 1 || !BLOCK.test(n.tagName)) return false;
      if (n.tagName === 'MJX-CONTAINER') return n.getAttribute('display') === 'true';
      return true;
    }
    // The pieces of a container's content, or null when it has loose inline content (no cut).
    // dry = only count: nothing is moved, so a question that is not cut stays exactly as it was.
    function pieces(box, dry) {
      var kids = [].slice.call(box.childNodes).filter(function (n) {
        return n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim());
      });
      if (!kids.length || !kids.every(isBlock)) return null;
      var out = [];
      kids.forEach(function (c) { out = out.concat(expand(c, dry)); });
      return out;
    }
    function expand(c, dry) {
      if (c.tagName === 'DIV' && !c.classList.contains('opts')) {
        var sub = pieces(c, dry);
        if (!sub || sub.length < 2) return [c];
        if (dry) return sub;
        return sub.map(function (p) { var w = c.cloneNode(false); w.removeAttribute('id'); w.appendChild(p); return w; });
      }
      if ((c.tagName === 'OL' || c.tagName === 'UL') && c.children.length > 1 &&
          [].every.call(c.childNodes, function (n) { return n.tagName === 'LI' || (n.nodeType !== 1 && !n.textContent.trim()); })) {
        var lis = [].slice.call(c.children), st = parseInt(c.getAttribute('start'), 10) || 1;
        if (dry) return lis;
        return lis.map(function (li, i) {
          var l = c.cloneNode(false);
          if (c.tagName === 'OL') l.setAttribute('start', String(st + i));
          if (i) l.classList.add('qlc');
          if (i < lis.length - 1) l.classList.add('qlo');
          l.appendChild(li);
          return l;
        });
      }
      return [c];
    }
    function splitQ(b, out) {
      var qb = b.querySelector(':scope > .qb');
      function group(ps) {
        var gs = [];
        ps.forEach(function (p) {
          // MCQ options stay with the line before them.
          if (p.classList && p.classList.contains('opts') && gs.length) gs[gs.length - 1].push(p);
          else gs.push([p]);
        });
        return gs;
      }
      var dry = qb && pieces(qb, true);
      if (!dry || group(dry).length < 4) return false;
      var groups = group(pieces(qb, false));
      // First and last chunks hold two pieces each, so no single line is left alone on a page.
      var n = groups.length, chunks = [groups[0].concat(groups[1])];
      for (var g = 2; g < n - 2; g++) chunks.push(groups[g]);
      chunks.push(groups[n - 2].concat(groups[n - 1]));
      qb.textContent = '';
      chunks[0].forEach(function (p) { qb.appendChild(p); });
      b.classList.add('qsplit');
      out.push(b);
      var sub = b.classList.contains('sub');
      for (var c = 1; c < chunks.length; c++) {
        var q = el('div', 'q qc' + (sub ? ' sub' : '') + (c === chunks.length - 1 ? ' qend' : ''));
        q.appendChild(el('div', 'qn'));
        var nb = el('div', 'qb');
        chunks[c].forEach(function (p) { nb.appendChild(p); });
        q.appendChild(nb);
        out.push(q);
      }
      return true;
    }

    // 1. Split long questions, solutions and answer-key tables into smaller blocks.
    var list = [];
    [].slice.call(flow.children).forEach(function (b) {
      if (b.matches('.q') && !b.matches('.q.sol') && splitQ(b, list)) return;
      var box = b.matches('.q.sol') ? b.querySelector('.solbox') : null;
      if (box) {
        var lab = box.querySelector('.sl');
        var kids = [].slice.call(box.childNodes).filter(function (n) {
          return n !== lab && n.nodeType !== 8 && !(n.nodeType === 3 && !n.textContent.trim());
        });
        box.remove();
        b.setAttribute('data-keep', 'next');
        list.push(b);
        if (!kids.length) kids = [d.createTextNode('')];
        kids.forEach(function (k, i) {
          var last = i === kids.length - 1;
          var part = el('div', 'solp' + (last ? ' last' : ''));
          var inner = el('div', 'solbox' + (i === 0 ? ' first' : '') + (last ? ' last' : ''));
          if (i === 0 && lab) inner.appendChild(lab);
          inner.appendChild(k);
          part.appendChild(inner);
          list.push(part);
        });
        return;
      }
      if (b.matches('table.key')) {
        var head = b.tHead, cg = b.querySelector('colgroup');
        var rows = b.tBodies[0] ? [].slice.call(b.tBodies[0].rows) : [];
        if (!rows.length) { list.push(b); return; }
        rows.forEach(function (row, i) {
          var t = el('table', 'key' + (i ? ' krow' : ''));
          if (cg) t.appendChild(cg.cloneNode(true));
          if (!i && head) t.appendChild(head);
          var tb = el('tbody');
          tb.appendChild(row);
          t.appendChild(tb);
          var w = el('div', 'kwrap' + (i === rows.length - 1 ? ' kend' : ''));
          w.appendChild(t);
          list.push(w);
        });
        return;
      }
      list.push(b);
    });

    // 2. Glue headings to the block after them.
    var blocks = [];
    for (var i = 0; i < list.length; i++) {
      var b = list[i], g = null, cur = b;
      while (cur.getAttribute('data-keep') === 'next' && !cur.hasAttribute('data-span') &&
             i + 1 < list.length && !list[i + 1].hasAttribute('data-span')) {
        if (!g) { g = el('div', 'glue'); g.appendChild(cur); }
        cur = list[++i];
        g.appendChild(cur);
      }
      blocks.push(g || b);
    }
    blocks.forEach(function (b) {
      b.classList.add('blk');
      b._full = cfg.cols === 1 || b.hasAttribute('data-span');
      flow.appendChild(b);
    });

    // 3. An off-screen page used to measure blocks at the real widths.
    var mz = el('div', 'page mz' + (cfg.border ? ' bordered' : ''));
    var mpin = el('div', 'pin'), mpc = el('div', 'pc'), mfull = el('div'), mband = el('div', 'band');
    var mcol = el('div', 'col r');
    mband.appendChild(el('div', 'col l'));
    mband.appendChild(mcol);
    mpc.appendChild(mfull);
    mpc.appendChild(mband);
    mpin.appendChild(mpc);
    mz.appendChild(mpin);
    body.appendChild(mz);

    // Shrink equations, tables, images and code that are wider than their column.
    function fixWide(b) {
      var els = b.querySelectorAll('mjx-container, img, table, pre, svg');
      for (var q = 0; q < els.length; q++) {
        var e = els[q], tag = e.tagName.toLowerCase();
        if (tag === 'svg' && e.closest('mjx-container')) continue;
        var box = e.parentElement;
        while (box && box !== b && /^inline/.test(getComputedStyle(box).display)) box = box.parentElement;
        if (!box) continue;
        var cs = getComputedStyle(box);
        var avail = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        var inner = tag === 'mjx-container' ? (e.querySelector('svg') || e) : e;
        var w = Math.max(inner.getBoundingClientRect().width, e.scrollWidth || 0);
        if (avail > 20 && w > avail + 0.5) {
          e.style.zoom = Math.max(0.3, avail / w).toFixed(3);
          e.setAttribute('data-z', '1');
        }
      }
      // Anything else still wider than its box (nowrap text, wide inline blocks): shrink the
      // innermost overflowing block first, so its parents stop overflowing too.
      var all = b.querySelectorAll('p, li, div, td, th, span');
      for (var r = all.length - 1; r >= 0; r--) {
        var x = all[r];
        if (x.closest('mjx-container') || x.hasAttribute('data-z')) continue;
        var dsp = getComputedStyle(x).display;
        if (/^inline($|-flex|-grid)?$/.test(dsp) && dsp !== 'inline-block') continue;
        if (x.clientWidth > 20 && x.scrollWidth > x.clientWidth + 1) {
          x.style.zoom = Math.max(0.3, x.clientWidth / x.scrollWidth).toFixed(3);
          x.setAttribute('data-z', '1');
        }
      }
    }

    function run(k) {
      body.style.setProperty('--k', String(k));
      [].forEach.call(d.querySelectorAll('[data-z]'), function (e) { e.style.zoom = ''; e.removeAttribute('data-z'); });
      src.insertBefore(hdr, flow);
      blocks.forEach(function (b) { flow.appendChild(b); });
      pagesEl.textContent = '';

      var H = mpc.clientHeight - 2;
      mfull.appendChild(hdr);
      var hH = rh(hdr);
      var hs = blocks.map(function (b) {
        (b._full ? mfull : mcol).appendChild(b);
        fixWide(b);
        var h = rh(b);
        if (h > H) {
          b.style.zoom = Math.max(0.45, H / h).toFixed(3);
          b.setAttribute('data-z', '1');
          h = rh(b);
        }
        return h;
      });

      var pages = 0, pc = null, rem = 0, fresh = true;
      function newPage() {
        var pg = el('div', 'page' + (cfg.border ? ' bordered' : ''));
        if (cfg.wm) pg.insertAdjacentHTML('beforeend', cfg.wm);
        var pin = el('div', 'pin');
        pc = el('div', 'pc');
        pin.appendChild(pc);
        pg.appendChild(pin);
        pagesEl.appendChild(pg);
        pages++;
        rem = H;
        fresh = true;
      }
      function put(node, h) { pc.appendChild(node); rem -= h; fresh = false; }

      newPage();
      put(hdr, hH);
      var n = blocks.length, x, i = 0;
      while (i < n) {
        if (blocks[i]._full) {
          var need = hs[i];
          if (blocks[i].getAttribute('data-keep') === 'next' && i + 1 < n) need += Math.min(hs[i + 1], H / 4);
          if (need > rem && !fresh) newPage();
          put(blocks[i], hs[i]);
          i++;
          continue;
        }
        var j = i;
        while (j < n && !blocks[j]._full) j++;
        while (i < j) {
          var a = i, sl = 0;
          while (a < j && sl + hs[a] <= rem) { sl += hs[a]; a++; }
          if (a === i) {
            if (!fresh) { newPage(); continue; }
            a = i + 1;
          }
          var c = a, sr = 0;
          while (c < j && sr + hs[c] <= rem) { sr += hs[c]; c++; }
          var split = a, end = c;
          if (c === j) {
            // Everything left fits on this page: split it so both columns are about equal.
            var tot = 0;
            for (x = i; x < j; x++) tot += hs[x];
            var best = Infinity, acc = 0;
            for (x = i; x <= j; x++) {
              var m = Math.max(acc, tot - acc);
              if (m <= best + 0.5) { if (m < best) best = m; split = x; }
              if (x < j) acc += hs[x];
            }
          }
          var band = el('div', 'band'), L = el('div', 'col l'), R = el('div', 'col r'), hl = 0, hr = 0;
          for (x = i; x < split; x++) { L.appendChild(blocks[x]); hl += hs[x]; }
          for (x = split; x < end; x++) { R.appendChild(blocks[x]); hr += hs[x]; }
          band.appendChild(L);
          band.appendChild(R);
          put(band, Math.max(hl, hr));
          i = end;
          if (i < j) newPage();
        }
      }
      return pages;
    }

    var kmin = Math.max(0.6, 8 / (cfg.fs || 11.5));
    var k = 1, pages = run(k);
    if (cfg.pages > 0) {
      while (pages > cfg.pages && k > kmin + 0.001) {
        k = Math.max(kmin, k - 0.04);
        pages = run(k);
      }
    }
    mz.remove();
    var msg = pages + (pages === 1 ? ' page' : ' pages');
    if (cfg.pages > 0) {
      msg += pages <= cfg.pages
        ? (k < 1 ? ' · shrunk to ' + Math.round(k * 100) + '% to fit' : '')
        : ' · could not fit in ' + cfg.pages + ' even at the smallest size (try Compact or 2 Column)';
    }
    return msg;
  }

  function buildDoc(kind, ctx, opts) {
    const o = opts || {};
    const pr = ctx.profile;
    LANG = ctx.lang || 'en';
    const hi = LANG === 'hi';
    const label = kind === 'key' ? tr('Answer Key') : kind === 'sol' ? tr('Solutions') : '';
    const part = kind === 'key' ? keyBody(ctx) : kind === 'sol' ? solBody(ctx) : ctx.isDpp ? dppBody(ctx) : qpBody(ctx);
    const title = fileTitle(ctx, kind);
    let wm = '';
    if (pr.watermark === 'logo' && pr.logoImg) wm = '<div class="wm"><img src="' + pr.logoImg + '" alt=""></div>';
    else if (pr.watermark === 'text' && (pr.watermarkText || pr.instituteName)) wm = '<div class="wm"><span>' + esc(pr.watermarkText || pr.instituteName) + '</span></div>';
    const math = !!ctx.math;
    const dens = DENSITY[ctx.paper.density] ? ctx.paper.density : 'normal';
    const cols = kind === 'qp' && (ctx.isDpp || ctx.paper.twoCol) ? 2 : 1;
    const cfg = { cols, fs: DENSITY[dens], pages: kind === 'qp' ? (Number(ctx.paper.pages) || 0) : 0, border: !ctx.isDpp && !!pr.border, wm, hi };
    // Devanagari font for Hindi papers; Latin text (formulas, units) stays in Times.
    const fontLink = hi ? '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+Devanagari:wght@400;700&display=swap">' : '';
    const mjConfig = math ? `<script>window.MathJax={loader:{load:['input/tex','input/asciimath','[tex]/mhchem','output/svg']},tex:{packages:{'[+]':['mhchem']},inlineMath:[['$','$'],['\\\\(','\\\\)']],displayMath:[['$$','$$'],['\\\\[','\\\\]']]},asciimath:{delimiters:[['\`','\`']]},svg:{fontCache:'global'},options:{ignoreHtmlClass:'tex2jax_ignore',processHtmlClass:'tex2jax_process',skipHtmlTags:['script','noscript','style','textarea','pre','code']}};<\/script><script src="${MATHJAX_SRC}" async><\/script>` : '';
    const bar = o.preview ? '' : `<div class="bar"><div><b>${esc(title)}</b><div class="tip" id="st">Rendering questions…</div></div><div style="display:flex;gap:8px;align-items:center;"><span class="tip">In the print dialog choose <b>Save as PDF</b>, paper A4, margins <b>None</b></span><button onclick="window.print()">Print / Save PDF</button><button class="ghost" onclick="window.close()">Close</button></div></div>`;
    const ready = `<script>(function(){var AUTO=${o.autoprint ? 'true' : 'false'},MJ=${math ? 'true' : 'false'};
var CFG=${JSON.stringify(cfg).replace(/</g, '\\u003c')};
var PAGINATE=${paginate.toString()};
function imgs(){var l=[].slice.call(document.images);return Promise.all(l.map(function(i){i.loading='eager';return i.complete?1:new Promise(function(r){i.onload=i.onerror=r;});}));}
function mj(){if(!MJ)return Promise.resolve();return new Promise(function(res){var t=0;(function w(){if(window.MathJax&&MathJax.startup&&MathJax.startup.promise){MathJax.startup.promise.then(res,res);}else if(t++<150){setTimeout(w,100);}else{res();}})();});}
function fonts(){if(!document.fonts||!document.fonts.ready)return Promise.resolve();var l=CFG.hi&&document.fonts.load?Promise.all([document.fonts.load('400 1em "Noto Serif Devanagari"','अ'),document.fonts.load('700 1em "Noto Serif Devanagari"','अ')]).catch(function(){}):Promise.resolve();return l.then(function(){return document.fonts.ready;}).catch(function(){});}
function layout(){var m='';try{m=PAGINATE(CFG);}catch(e){console.error(e);document.body.classList.add('nopag');}return m;}
function done(m){var s=document.getElementById('st');if(s)s.textContent='Ready'+(m?' — '+m:'')+' · tap Print / Save PDF';document.body.classList.add('ready');if(AUTO)setTimeout(function(){window.print();},350);}
var fired=false;function go(){if(fired)return;fired=true;Promise.race([Promise.all([imgs(),mj()]),new Promise(function(r){setTimeout(r,15000);})]).then(fonts).then(function(){done(layout());});}
if(document.readyState==='complete')go();else window.addEventListener('load',go);})();<\/script>`;
    const docClass = ctx.isDpp ? ' doc-dpp' : '';
    const docHeader = ctx.isDpp ? dppHeaderHtml(Object.assign({}, ctx, { kind }), label) : headerHtml(Object.assign({}, ctx, { kind }), label);
    return `<!DOCTYPE html><html lang="${hi ? 'hi' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${fontLink}<style>${DOC_CSS}</style>${mjConfig}</head>` +
      `<body class="dens-${dens} cols${cols}${hi ? ' lang-hi' : ''}${o.preview ? ' preview' : ''}${docClass}">${glyphDefs(part.head + part.flow)}${bar}<div id="pages"></div>` +
      `<div id="src" class="${math ? 'tex2jax_process' : 'tex2jax_ignore'}"><div class="hdrblk">${docHeader}${part.head}</div><div class="flow">${part.flow}</div></div>${ready}</body></html>`;
  }

  function fileTitle(ctx, kind) {
    const base = [ctx.profile.instituteName, ctx.paper.testName || 'Test'].filter(Boolean).join(' - ');
    const suf = kind === 'key' ? 'Answer Key' : kind === 'sol' ? 'Solutions' : 'Question Paper';
    const set = ctx.resolved.set > 1 ? ' (Set ' + String.fromCharCode(64 + ctx.resolved.set) + ')' : '';
    return (base + ' - ' + suf + set).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function makeCtx(items, paper) {
    const st = app().stream;
    LANG = paperLang(paper);
    const isDpp = activeMode === 'dpp';
    const docPaper = isDpp
      ? Object.assign({}, paper, { groupSections: false, twoCol: true, hideMarks: true, hideDateTime: true, instructions: '', remark: '' })
      : paper;
    const resolved = resolvePaper(items, docPaper);
    let hiMissing = 0;
    if (LANG === 'hi') for (const b of resolved.blocks) for (const e of b.entries) if (!hiOf(e.q)) hiMissing++;
    return {
      paper: docPaper,
      profile,
      resolved,
      lang: LANG,
      hiMissing,
      isDpp,
      subject: subjectTitle(st, S ? S.subj : st.defaultSubj),
      math: app().streamAllowsMathJax(app().streamId)
    };
  }

  async function withTextbook(items, paper) {
    if (paperLang(paper || (S && S.paper)) === 'hi' && app().ensureHindiLoaded) await app().ensureHindiLoaded(app().streamId);
    if (items.some(i => i.src === 'tb') && !tbLoaded()) await app().ensureTextbookLoaded(app().streamId);
    // MHT CET keeps question HTML in shards; load it before the paper is built.
    if (app().ensureQuestionHtml) await app().ensureQuestionHtml(items.map(i => (lookup(i.uid) || {}).q).filter(Boolean));
  }

  // Cards drawn in the generator whose HTML is not loaded yet; fetched after render, then redrawn.
  let htmlWanted = [];
  let htmlLoading = false;
  function wantHtml(q) {
    const A = app();
    if (A.questionNeedsHtml && A.questionNeedsHtml(q)) { htmlWanted.push(q); return true; }
    return false;
  }
  function loadWantedHtml() {
    if (!htmlWanted.length || htmlLoading) { htmlWanted = []; return; }
    const list = htmlWanted;
    htmlWanted = [];
    htmlLoading = true;
    const sid = app().streamId;
    app().ensureQuestionHtml(list).then(() => {
      htmlLoading = false;
      if (app().streamId === sid) rerender();
    });
  }
  const SKEL = '<div class="skel-block" style="width:90%;height:14px;margin-bottom:8px;"></div><div class="skel-block" style="width:60%;height:14px;"></div>';

  // Pre-rendered SVG math references glyph paths kept once in the app page; copy the used ones.
  function glyphDefs(html) {
    const holder = document.querySelector('.mjx-glyphs');
    if (!holder || html.indexOf('#MJX-') < 0) return '';
    const ids = new Set();
    html.replace(/href="#(MJX-[^"]+)"/g, (_, id) => { ids.add(id); return _; });
    let paths = '';
    for (const id of ids) {
      const el = holder.querySelector('[id="' + id.replace(/"/g, '') + '"]');
      if (el) paths += el.outerHTML;
    }
    return paths ? '<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0" aria-hidden="true"><defs>' + paths + '</defs></svg>' : '';
  }

  async function exportDoc(kind, mode, items, paper) {
    const its = items || S.items;
    const pp = paper || S.paper;
    if (!its.length) { toast('Select at least one question first.', 'err'); return; }
    // Open the window synchronously (inside the click) so pop-up blockers allow it.
    const w = mode === 'html' ? null : window.open('', '_blank');
    if (w) { try { w.document.write('<p style="font:14px system-ui;padding:20px">Preparing paper…</p>'); } catch (_) {} }
    await withTextbook(its, pp);
    const ctx = makeCtx(its, pp);
    if (ctx.resolved.missing) toast(ctx.resolved.missing + ' question(s) no longer exist in the dataset and were skipped.', 'err');
    if (ctx.hiMissing) toast(ctx.hiMissing + ' question(s) are not translated into Hindi yet and print in English.', 'err');
    if (!items && pp.saveOnDownload) savePaper(true);
    if (mode === 'html' || !w) {
      const html = buildDoc(kind, ctx, { autoprint: false });
      const blob = new Blob([html], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileTitle(ctx, kind) + '.html';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      if (!w && mode !== 'html') toast('Pop-up blocked — downloaded as HTML instead. Open it and print to PDF.', 'err');
      else toast('Downloaded. Open the file and use Print → Save as PDF.', 'ok');
      return;
    }
    w.document.open();
    w.document.write(buildDoc(kind, ctx, { autoprint: true }));
    w.document.close();
  }

  /* ───────────── saved papers ───────────── */
  function loadPapers() { const p = readJSON(PAPERS_KEY, []); return Array.isArray(p) ? p : []; }
  function savePaper(silent) {
    if (!S.items.length) { if (!silent) toast('Nothing to save yet.', 'err'); return; }
    const papers = loadPapers();
    const t = paperTotals(S.items, S.paper);
    const rec = {
      id: S.editingId || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
      stream: S.sid,
      streamName: app().stream.name,
      subj: S.subj,
      title: S.paper.testName || 'Untitled test',
      updatedAt: Date.now(),
      count: t.count,
      marks: t.marks,
      items: S.items.map(i => Object.assign({ uid: i.uid, src: i.src, marks: i.marks, sec: i.sec }, i.part ? { part: i.part } : {})),
      paper: Object.assign({}, S.paper)
    };
    const ix = papers.findIndex(p => p.id === rec.id);
    if (ix >= 0) { rec.createdAt = papers[ix].createdAt; papers[ix] = rec; } else { rec.createdAt = Date.now(); papers.unshift(rec); }
    if (writeJSON(PAPERS_KEY, papers)) {
      S.editingId = rec.id;
      persistDraft();
      if (!silent) { toast('Saved to My Papers.', 'ok'); rerender(); }
    }
  }

  let pendingOpen = null; // { id, mode } when a saved paper from another stream is opened

  function loadIntoDraft(rec, duplicate) {
    S.items = rec.items.map(i => Object.assign({}, i));
    syncPyqSecs(S.items);
    S.paper = Object.assign(newPaperSettings(subjectTitle(app().stream, rec.subj)), rec.paper || {});
    if (rec.subj && app().stream.subjects[rec.subj]) S.subj = rec.subj;
    S.editingId = duplicate ? null : rec.id;
    if (duplicate) S.paper.testName = (S.paper.testName || 'Test') + ' (copy)';
    if (rec.items.some(i => i.src === 'tb') && S.source === 'pyq') S.source = 'both';
    persistDraft();
  }

  /* ───────────── image upload ───────────── */
  function resizeImage(file, maxW) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = reject;
      fr.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const scale = Math.min(1, maxW / img.width);
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          const g = c.getContext('2d');
          const png = /png|gif|webp|svg/i.test(file.type);
          if (!png) { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
          g.drawImage(img, 0, 0, c.width, c.height);
          resolve(png ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  /* ───────────── UI rendering ───────────── */
  let mainEl = null;
  function rerender() {
    const view = activeMode === 'dpp' ? 'dpp' : 'paper';
    if (mainEl && app().view === view) render(mainEl, activeMode);
  }

  function stepBar() {
    const steps = activeMode === 'dpp'
      ? [['select', '1', 'Generate DPP', 'Generate'], ['settings', '2', 'DPP Settings', 'Settings'], ['download', '3', 'Download DPP', 'Download']]
      : [['select', '1', 'Select Questions', 'Select'], ['settings', '2', 'Paper Settings', 'Settings'], ['download', '3', 'Download', 'Download']];
    return '<div class="pg-steps" role="tablist">' + steps.map(([k, n, l, sl]) =>
      `<button class="pg-step ${S.ui.step === k ? 'active' : ''}" role="tab" aria-selected="${S.ui.step === k}" onclick="PaperGen.go('${k}')"><span class="pg-step-n">${n}</span><span class="pg-step-l">${l}</span><span class="pg-step-s">${sl}</span></button>`
    ).join('') + '</div>';
  }

  function footerBar() {
    const t = paperTotals(S.items, S.paper);
    const back = S.ui.step === 'settings' ? `<button class="btn sm" onclick="PaperGen.go('select')">Back</button>`
      : S.ui.step === 'download' ? `<button class="btn sm" onclick="PaperGen.go('settings')">Back</button>` : '';
    const next = S.ui.step === 'select' ? `<button class="btn sm primary" onclick="PaperGen.go('settings')" ${t.count ? '' : 'disabled'}>Next ${app().ICONS.arrow}</button>`
      : S.ui.step === 'settings' ? `<button class="btn sm primary" onclick="PaperGen.go('download')" ${t.count ? '' : 'disabled'}>Next ${app().ICONS.arrow}</button>` : '';
    return `<div class="pg-footer">
      <button class="pg-total" onclick="PaperGen.openSelected()" title="Review selected questions">
        <span><b id="pgCount">${t.count}</b> Questions</span><span class="pg-dot"></span><span><b id="pgMarks">${fmtM(t.marks)}</b> Marks</span>
      </button>
      <div class="pg-footer-actions">
        ${S.ui.step === 'select' && t.count ? `<button class="btn sm" onclick="PaperGen.clearAll()">Clear</button>` : ''}
        ${back}${next}
      </div>
    </div>`;
  }

  function render(main, mode) {
    mainEl = main;
    activeMode = mode === 'dpp' ? 'dpp' : 'paper';
    const A = app();
    if (!A || !A.stream) return;
    S = ensureDraft(A.streamId, activeMode);
    if (activeMode === 'dpp' && !S.paper.testName) S.paper.testName = subjectTitle(A.stream, S.subj) + ' : Daily Practice Paper';

    if (pendingOpen) {
      const rec = loadPapers().find(p => p.id === pendingOpen.id && p.stream === A.streamId);
      if (rec) { loadIntoDraft(rec, pendingOpen.mode === 'dup'); S.ui.step = pendingOpen.mode === 'edit' || pendingOpen.mode === 'dup' ? 'select' : 'download'; }
      pendingOpen = null;
    }

    // Textbook data loads lazily; re-render once it arrives.
    if (S.source !== 'pyq' && !tbLoaded()) {
      const sid = A.streamId;
      A.ensureTextbookLoaded(sid).then(() => { if (A.streamId === sid) rerender(); });
    } else if (S.items.some(i => i.src === 'tb') && !tbLoaded()) {
      const sid = A.streamId;
      A.ensureTextbookLoaded(sid).then(() => { if (A.streamId === sid) rerender(); });
    }

    let body = '';
    if (S.ui.step === 'select') body = renderSelect();
    else if (S.ui.step === 'settings') body = renderSettings();
    else body = renderDownload();

    main.innerHTML = `
      <div class="view-enter pg-view">
        <div class="topbar">
          <div style="display:flex;align-items:center;gap:10px;">
            <button class="btn sm sidebar-expand-btn" onclick="toggleSidebarCollapse()" title="Expand sidebar">${A.ICONS.sidebar}</button>
            <div>
              <h1 class="page-title">${activeMode === 'dpp' ? 'DPP Generator' : 'Paper Generator'}</h1>
              <div class="page-meta">${activeMode === 'dpp' ? 'Generate a daily random practice set, then review, customize, save, and download it' : isNeet() ? 'Build a custom paper from NEET/AIPMT questions, then export its answer key and solutions' : 'Create a board-pattern question paper for your institute'} · ${esc(A.stream.name)}${S.editingId ? ' · <span style="color:var(--accent)">editing saved paper</span>' : ''}</div>
            </div>
          </div>
        </div>
        ${stepBar()}
        ${body}
        ${footerBar()}
      </div>`;
    if (S.ui.step === 'settings') schedulePreview(true);
    A.scheduleMathJax();
    loadWantedHtml();
  }

  /* Step 1 — select */
  function renderSelect() {
    const A = app();
    const st = A.stream;
    const hasTb = A.streamHasTextbook(A.streamId);
    const subjKeys = Object.keys(st.subjects);
    const subjSeg = subjKeys.length > 1 ? `<div class="pg-seg">${subjKeys.map(k =>
      `<button class="${S.subj === k ? 'active' : ''}" onclick="PaperGen.setSubj('${esc(k)}')">${esc(st.subjects[k].code || st.subjects[k].navTitle || k)}</button>`).join('')}</div>` : '';
    const srcSeg = hasTb && !tbOnly() ? `<div class="pg-seg">${[['pyq', isNeet() ? 'Past-paper PYQs' : 'Board PYQs'], ['tb', 'Textbook'], ['both', isNeet() ? 'Past papers + Textbook' : 'Both']].map(([k, l]) =>
      `<button class="${S.source === k ? 'active' : ''}" onclick="PaperGen.setSource('${k}')">${l}</button>`).join('')}</div>` : '';

    const banner = activeMode === 'dpp' ? `<div class="pg-banner">
      <div class="pg-banner-ic">${A.ICONS.mock}</div>
      <div class="pg-banner-txt">Build a fresh random practice set from ${hasTb ? '<b>PYQs and textbook questions</b>' : isNeet() ? '<b>NEET/AIPMT past-paper questions</b>' : '<b>available subject questions</b>'}. Choose chapters and question counts, then review and configure the printable DPP.</div>
    </div>` : `<div class="pg-banner">
      <div class="pg-banner-ic">${A.ICONS.mock}</div>
      <div class="pg-banner-txt">Pick questions chapter-wise from ${tbOnly() ? 'the <b>Balbharati textbook exercises</b>' : `<b>${st.papersCount || ''} ${isNeet() ? 'NEET/AIPMT past papers' : 'board papers'}</b>${hasTb ? ' and the <b>textbook exercises</b>' : ''}`}, or let us build a <b>${isNeet() ? 'random NEET practice paper' : 'random board-pattern paper'}</b> in one tap.</div>
      <button class="btn sm primary" onclick="PaperGen.toggleRandom()">${S.ui.randomOpen ? 'Close Random' : 'Random Paper'}</button>
    </div>`;

    const top = `<div class="pg-toolbar">${subjSeg}${srcSeg}</div>`;
    const loadingTb = S.source !== 'pyq' && !tbLoaded() ? `<div class="panel pg-note">Loading textbook questions…</div>` : '';

    let content;
    if (activeMode === 'dpp') content = renderRandomPanel() + (S.items.length ? renderSelectedList() : '');
    else if (S.ui.openCh === '__sel') content = renderSelectedList();
    else if (S.ui.openCh) content = renderChapterQs(S.ui.openCh);
    else content = renderChapterList();
    return activeMode === 'dpp'
      ? banner + top + loadingTb + content
      : banner + (S.ui.randomOpen ? renderRandomPanel() : '') + top + loadingTb + content;
  }

  function renderChapterList() {
    const st = app().stream;
    const sub = st.subjects[S.subj];
    const selByCh = {};
    for (const it of S.items) { const h = lookup(it.uid); if (h) selByCh[h.q.chapter_id] = (selByCh[h.q.chapter_id] || 0) + 1; }
    const rows = sub.meta.map(ch => {
      const pool = chapterPool(ch.id);
      const n = selByCh[ch.id] || 0;
      return `<button class="pg-ch" onclick="PaperGen.openCh('${esc(ch.id)}')">
        <span class="pg-ch-title">${esc(ch.title)}<span class="pg-ch-sub">${pool.length} questions available${ch.marks ? ' · weightage ' + esc(ch.marks) : ''}</span></span>
        ${n ? `<span class="pg-badge">${n}</span>` : ''}
        <span class="pg-chev">›</span>
      </button>`;
    }).join('');
    return `<div class="pg-chlist">${rows}</div>`;
  }

  function qCard(e, opts) {
    const A = app();
    const q = e.q;
    const sel = isSelected(q.uid);
    const showSol = S.ui.filters.showSol;
    const tagSrc = e.src === 'pyq' ? esc(q.year || q.paper_label || 'PYQ') + ' · ' + esc(q.q_num || '') : 'Textbook' + (q.page ? ' · ' + esc(q.page) : '') + (q.exercise ? ' · ' + esc(String(q.exercise).replace(/^Exercises?\s*·\s*/i, '')) : '');
    const sec = secInfo(e.sec);
    const pending = wantHtml(q);
    const optsHtml = q.is_mcq && q.options && q.options.length ? `<div class="pg-opts">${q.options.map((o, i) =>
      `<div class="pg-opt ${showSol && i === q.correct_idx ? 'ok' : ''}"><b>${optLabel(i, profile.optStyle)}</b> <span>${pending ? '…' : (q.options_html && q.options_html[i]) || esc(o)}</span></div>`).join('')}</div>` : '';
    const sol = showSol ? `<div class="sol-box"><div class="sol-label">Solution</div>${pending ? '<p>Loading…</p>' : q.solution_html || '<p>No inline solution cached.</p>'}</div>` : '';
    const mathCls = A.streamAllowsMathJax(A.streamId) ? 'tex2jax_process' : 'tex2jax_ignore';
    const marks = opts && opts.marks != null ? opts.marks : e.marks;
    return `<article class="pg-q ${sel ? 'is-sel' : ''} ${mathCls}" data-uid="${esc(q.uid)}" data-src="${e.src}" onclick="PaperGen.toggle(event,this)">
      <div class="pg-q-head">
        <span class="pg-check" aria-hidden="true"></span>
        <span class="tag">${tagSrc}</span>
        <span class="tag">${esc(sec.name)}</span>
        <span class="tag marks">${fmtM(marks)}M${e.src === 'tb' ? '*' : ''}</span>
        ${(q.repeat_count || 1) >= 2 ? `<span class="tag repeat">Asked ${q.repeat_count}x</span>` : ''}
      </div>
      <div class="q-prompt">${pending ? SKEL : q.prompt_html || '<p>' + esc(q.prompt_text) + '</p>'}</div>
      ${optsHtml}${sol}
    </article>`;
  }

  function renderChapterQs(chId) {
    const st = app().stream;
    const sub = st.subjects[S.subj];
    const ch = sub.meta.find(c => c.id === chId) || sub.meta[0];
    const f = S.ui.filters;
    const list = filteredPool(ch.id);
    const shown = list.slice(0, S.ui.shown);
    const yq = new Map();
    if (S.source !== 'tb') for (const q of sub.questions) if (q.chapter_id === ch.id && !yq.has(q.year)) yq.set(q.year, q);
    const years = Array.from(yq.keys()).sort((a, b) => cmpNewest(yq.get(a), yq.get(b)));
    const secOpts = sections().map(s => `<option value="${esc(s[0])}" ${f.section === s[0] ? 'selected' : ''}>${esc(secInfo(s[0]).name)}</option>`).join('');
    const yearOpts = years.map(y => `<option value="${esc(y)}" ${f.year === y ? 'selected' : ''}>${esc(y)}</option>`).join('');
    const allSel = shown.length && shown.every(e => isSelected(e.q.uid));
    return `
      <div class="pg-chhead">
        <button class="btn sm" onclick="PaperGen.openCh(null)">‹ Chapters</button>
        <div class="pg-chhead-t">${esc(ch.title)}<span>${list.length} matching</span></div>
      </div>
      <div class="toolbar pg-filters">
        <input type="search" placeholder="Search question text…" value="${esc(f.search)}" oninput="PaperGen.filter('search',this.value)">
        <select onchange="PaperGen.filter('section',this.value)"><option value="all">All types</option>${secOpts}</select>
        ${years.length ? `<select onchange="PaperGen.filter('year',this.value)"><option value="all">All years</option>${yearOpts}</select>` : ''}
        <button class="btn sm ${f.mcqOnly ? 'active-filter' : ''}" onclick="PaperGen.filter('mcqOnly',${!f.mcqOnly})">MCQ only</button>
        <button class="btn sm ${f.showSol ? 'active-filter' : ''}" onclick="PaperGen.filter('showSol',${!f.showSol})">Show answers</button>
        <button class="btn sm" onclick="PaperGen.selectVisible(${allSel ? 'false' : 'true'})">${allSel ? 'Unselect shown' : 'Select shown'}</button>
      </div>
      ${S.source !== 'pyq' ? '<div class="pg-hint">* Textbook questions have no official marks — marks are estimated from answer length. Change them in “Selected”.</div>' : ''}
      <div class="pg-qlist">${shown.map(e => qCard(e)).join('') || '<div class="panel pg-note">No questions match these filters.</div>'}</div>
      ${list.length > shown.length ? `<div style="text-align:center;margin:14px 0;"><button class="btn" onclick="PaperGen.more()">Show more (${list.length - shown.length} left)</button></div>` : ''}`;
  }

  function renderSelectedList() {
    const marksSel = (it, i) => `<select class="pg-marks" onclick="event.stopPropagation()" onchange="PaperGen.setMarks(${i},this.value)">${MARK_CHOICES.concat(MARK_CHOICES.includes(Number(it.marks)) ? [] : [Number(it.marks)]).sort((a, b) => a - b).map(m =>
      `<option value="${m}" ${Number(it.marks) === m ? 'selected' : ''}>${fmtM(m)} M</option>`).join('')}</select>`;
    const partSel = (it, i, extra) => {
      const opts = [['', 'Part –'], ['A', 'Part (A)'], ['B', 'Part (B)']];
      const xl = extra ? secLayout(extra) : null;
      if (extra) opts.push(['X', xl && xl.q ? 'Q.' + xl.q : secInfo(extra).name]);
      const cur = extra && it.sec === extra ? 'X' : (it.part || '');
      return `<select class="pg-marks pg-part" title="Board question part: (A) or (B), each with its own “any N”${extra ? ', or the separate ' + esc(xl && xl.q ? 'Q.' + xl.q : secInfo(extra).name) : ''}" onclick="event.stopPropagation()" onchange="PaperGen.setPart(${i},this.value)">${opts.map(([v, l]) =>
        `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    };
    const groups = new Map();
    S.items.forEach((it, i) => { const k = it.sec; if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ it, i }); });
    const order = sections().map(s => s[0]).filter(k => groups.has(k)).concat(Array.from(groups.keys()).filter(k => !hasSec(k)));
    const mathCls = app().streamAllowsMathJax(app().streamId) ? 'tex2jax_process' : 'tex2jax_ignore';
    let html = `<div class="pg-chhead"><button class="btn sm" onclick="PaperGen.openCh(null)">‹ Chapters</button><div class="pg-chhead-t">Selected questions<span>${activeMode === 'dpp' ? 'Set marks, reorder or remove · printed with continuous DPP numbering' : 'Set marks, reorder or remove · grouped by paper section'}</span></div></div>`;
    if (!S.items.length) return html + '<div class="panel pg-note">No questions selected yet. Open a chapter and tap questions to add them.</div>';
    for (const k of order) {
      const list = groups.get(k);
      html += `<div class="sec-head pg-sechead"><span>${esc(secInfo(k).name)}</span><span class="mono">${secSummary(k, list.map(x => x.it))}</span></div>`;
      const home = homeOf(k);
      const splittable = S.paper.groupSections && (canSplit(k) || !!home);
      const extra = extraOf(home || k);
      for (const { it, i } of list) {
        const h = lookup(it.uid);
        if (!h) { html += `<div class="panel pg-note">Missing question ${esc(it.uid)} <button class="btn sm" onclick="PaperGen.remove(${i})">Remove</button></div>`; continue; }
        const q = h.q;
        const src = it.src === 'pyq' ? esc(q.year || 'PYQ') : 'Textbook';
        html += `<div class="pg-sel ${mathCls}">
          <div class="pg-sel-body"><div class="pg-sel-meta"><span class="tag">${src}</span><span class="tag">${esc(chapterName(q.chapter_id))}</span></div>
          <div class="q-prompt">${wantHtml(q) ? SKEL : q.prompt_html || '<p>' + esc(q.prompt_text) + '</p>'}</div></div>
          <div class="pg-sel-act">${marksSel(it, i)}${splittable ? partSel(it, i, extra) : ''}
            <div class="pg-sel-btns"><button class="btn sm" title="Move up" onclick="PaperGen.move(${i},-1)">↑</button><button class="btn sm" title="Move down" onclick="PaperGen.move(${i},1)">↓</button><button class="btn sm pg-del" title="Remove" onclick="PaperGen.remove(${i})">✕</button></div>
          </div>
        </div>`;
      }
    }
    return html;
  }

  function chapterName(chId) {
    const st = app().stream;
    for (const k of Object.keys(st.subjects)) { const m = st.subjects[k].meta.find(c => c.id === chId); if (m) return m.title; }
    return chId;
  }

  /* Random generator */
  let randomCfg = null;
  function boardBlueprint() {
    const out = {};
    for (const s of sections()) {
      const hint = String(s[2] || '');
      let n = (hint.match(/of\s+(\d+)/i) || [])[1] || (hint.match(/^(\d+)/) || [])[1] || (hint.match(/(\d+)\s*(?:Compulsory|×)/i) || [])[1];
      out[s[0]] = Math.min(isCet() || isNeet() ? maxPaperQuestions() : 20, parseInt(n, 10) || 4);
    }
    return out;
  }
  function chapterTestBlueprint() {
    const out = {};
    const def = { mcq: isCet() ? 25 : 5, vsa: 5, sa2: 5, sa3: 3, la4: 2, sa5: 1, mcq_g: 5, coding: 1, ext: 1, app: 1, ws: 2, novel: 3 };
    for (const s of sections()) out[s[0]] = def[s[0]] != null ? def[s[0]] : 3;
    return out;
  }
  function dppBlueprint() {
    const list = sections();
    const out = {};
    for (const s of list) out[s[0]] = 0;
    for (let i = 0; i < Math.min(10, list.length * 10); i++) out[list[i % list.length][0]]++;
    return out;
  }
  /* Target-marks papers. A "unit" is one board question type with a fixed mark: a section, or one
     part (A)/(B) of an SSC split question. attempt = questions that count ("any N"), count = printed. */
  function secMark(id) {
    const s = sections().find(x => x[0] === id);
    if (!s) return 0;
    if (isNeet()) return 4;
    const txt = s[1] + ' ' + (s[2] || '');
    if (/\d\s*[–-]\s*\d+(?:\.\d+)?\s*Marks?\b/i.test(txt)) return 0; // a range such as "1–2 Marks"
    const m = txt.match(/(\d+(?:\.\d+)?)\s*M(?:arks?)?\b/i);
    if (m) return parseFloat(m[1]);
    const fixed = app().stream && app().stream.tbSectionMarks;
    return fixed && fixed[id] > 0 ? fixed[id] : 0;
  }
  function neetSubjectQuestionCount() {
    return S && S.subj === 'neetb' ? 90 : 45;
  }
  function secAttempt(id) {
    if (isNeet()) {
      const count = neetSubjectQuestionCount();
      return { attempt: count, count };
    }
    const hint = String((sections().find(x => x[0] === id) || [])[2] || '');
    let m = hint.match(/any\s+(\d+)\s+of\s+(\d+)/i);
    if (m) return { attempt: +m[1], count: +m[2] };
    m = hint.match(/(\d+)\s*(?:compulsory|×)/i) || hint.match(/^(\d+)\s*MCQ/i);
    if (m) return { attempt: +m[1], count: +m[1] };
    return null;
  }
  // Board units of the stream, or null when a section has no fixed mark (English, CS: fill by marks).
  function markUnits() {
    const out = [];
    for (const s of sections()) {
      if (/older pattern/i.test(s[2] || '')) continue; // past-paper section the current board paper no longer has
      const k = s[0];
      const mark = secMark(k), at = secAttempt(k);
      if (!mark || !at) return null;
      const c = partsCfg(k);
      if (c && canSplit(k) && c.A.of && c.B.of) {
        for (const p of ['A', 'B']) out.push({ key: k + ':' + p, sec: k, part: p, mark, attempt: c[p].any, count: c[p].of });
      } else out.push({ key: k, sec: k, part: '', mark, attempt: at.attempt, count: at.count });
    }
    return out.length ? out : null;
  }
  function unitsTotal(units) { return Math.round(units.reduce((a, u) => a + Math.min(u.attempt, u.count) * u.mark, 0) * 10) / 10; }
  function boardTotal() { const u = markUnits(); return u ? unitsTotal(u) : 0; }
  // The board pattern scaled to T marks: same units and choices, fewer questions, exactly T where possible.
  function planForMarks(T) {
    const units = markUnits();
    if (!units) return null;
    const B = unitsTotal(units);
    const plan = units.map(u => Object.assign({}, u, { board: u.attempt, boardCount: u.count, attempt: Math.max(0, Math.round(u.attempt * T / B)) }));
    let diff = Math.round((T - unitsTotal(plan.map(u => Object.assign({}, u, { count: u.attempt })))) * 10) / 10;
    const ratio = (u) => u.attempt / (u.board || 1);
    for (let guard = 0; diff !== 0 && guard < 500; guard++) {
      if (diff > 0) {
        const fit = plan.filter(u => u.mark <= diff);
        if (!fit.length) break;
        const best = Math.max(...fit.map(u => u.mark));
        const u = fit.filter(x => x.mark === best).sort((a, b) => ratio(a) - ratio(b))[0];
        u.attempt++; diff -= u.mark;
      } else {
        const live = plan.filter(u => u.attempt > 0);
        if (!live.length) break;
        const fit = live.filter(u => u.mark <= -diff);
        const pick = fit.length
          ? fit.filter(x => x.mark === Math.max(...fit.map(y => y.mark))).sort((a, b) => ratio(b) - ratio(a))[0]
          : live.sort((a, b) => a.mark - b.mark)[0];
        pick.attempt--; diff += pick.mark;
      }
      diff = Math.round(diff * 10) / 10;
    }
    for (const u of plan) {
      const extra = u.boardCount - u.board;
      u.count = !u.attempt ? 0 : extra <= 0 ? u.attempt : u.attempt + Math.max(1, Math.round(u.attempt * extra / u.board));
      if (u.count > maxPaperQuestions()) u.count = maxPaperQuestions();
    }
    return plan;
  }
  function unitLabel(u) {
    const info = secInfo(u.sec);
    const lay = secLayout(u.sec);
    const q = lay.q ? 'Q.' + lay.q + (u.part || (isSst() && lay.part) ? ' (' + (u.part || lay.part) + ')' : '') + ' · ' : '';
    const c = u.part ? partsCfg(u.sec) : null;
    return q + (c ? c[u.part].title : info.name);
  }
  function setTarget(cfg, T) {
    cfg.target = Math.max(1, Math.min(isNeet() ? 800 : isCet() ? 300 : 200, Math.round(Number(T) || 0)));
    cfg.plan = planForMarks(cfg.target);
  }
  function ensureRandomCfg() {
    if (!randomCfg || randomCfg.sid !== S.sid || randomCfg.subj !== S.subj || randomCfg.mode !== activeMode) {
      const cet = isCet();
      const neet = isNeet();
      randomCfg = {
        sid: S.sid, subj: S.subj, mode: activeMode,
        chapters: new Set(app().stream.subjects[S.subj].meta.map(m => m.id)),
        counts: activeMode === 'dpp' ? dppBlueprint() : cet || neet ? boardBlueprint() : chapterTestBlueprint(),
        preset: activeMode === 'dpp' ? 'dpp' : 'marks'
      };
      if (activeMode !== 'dpp') setTarget(randomCfg, boardTotal() || (app().stream.group === 'ssc' ? 40 : app().streamId === 'eng' ? 80 : 50));
    }
    return randomCfg;
  }
  function renderRandomPanel() {
    const cfg = ensureRandomCfg();
    const sub = app().stream.subjects[S.subj];
    const avail = {};
    for (const chId of cfg.chapters) for (const e of chapterPool(chId)) avail[e.sec] = (avail[e.sec] || 0) + 1;
    const secRows = sections().map(s => {
      const k = s[0];
      return `<label class="pg-rnd-sec"><span>${esc(secInfo(k).name)}<small>${avail[k] || 0} available</small></span>
        <input type="number" min="0" max="${isNeet() ? maxPaperQuestions() : 60}" value="${cfg.counts[k] || 0}" oninput="PaperGen.rndCount('${esc(k)}',this.value)"></label>`;
    }).join('');
    const chRows = sub.meta.map(ch => `<label class="pg-rnd-ch"><input type="checkbox" ${cfg.chapters.has(ch.id) ? 'checked' : ''} onchange="PaperGen.rndCh('${esc(ch.id)}',this.checked)"> <span>${esc(ch.title)}</span></label>`).join('');
    const est = sections().reduce((a, s) => a + (cfg.counts[s[0]] || 0), 0);
    if (activeMode !== 'dpp') return renderMarksPanel(cfg, avail, chRows);
    return `<div class="panel pg-random">
      <div class="pg-random-head"><h3>${activeMode === 'dpp' ? 'Daily Practice Paper' : 'Random board-pattern paper'}</h3>
        ${activeMode === 'dpp' ? `<span class="pg-hint">${est} questions configured · change counts or chapters below</span>` : `<div class="pg-seg"><button class="${cfg.preset === 'chapter' ? 'active' : ''}" onclick="PaperGen.rndPreset('chapter')">Unit test</button><button class="${cfg.preset === 'board' ? 'active' : ''}" onclick="PaperGen.rndPreset('board')">Full board pattern</button></div>`}
      </div>
      <div class="pg-random-grid">
        <div><div class="pg-lbl">Questions per section</div>${secRows}</div>
        <div><div class="pg-lbl">Chapters <button class="pg-link" onclick="PaperGen.rndAll(true)">All</button> · <button class="pg-link" onclick="PaperGen.rndAll(false)">None</button></div><div class="pg-rnd-chs">${chRows}</div></div>
      </div>
      <div class="pg-random-foot"><span class="pg-hint">Source: ${esc(questionSourceLabel(S.source, app().stream))} · ${est} questions requested · ${activeMode === 'dpp' ? 'replaces the current DPP set' : 'replaces current selection'}</span>
        <button class="btn primary" onclick="PaperGen.generateRandom()">Generate ${activeMode === 'dpp' ? 'DPP' : 'Paper'}</button></div>
    </div>`;
  }

  function poolText(e) { return String(e.q.prompt_text || '') + ' ' + String(e.q.prompt_html || '').replace(/<[^>]+>/g, ' '); }
  // Math-only stems all read "[math]" as text, so dedupe those by id instead.
  function dedupeKey(e) {
    const txt = String(e.q.prompt_text || '');
    if (isSst()) {
      // "Complete the concept map" / "Identify the wrong pair" read alike: the picture or the options differ.
      const core = sstCore(txt).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const id = (String(e.q.solution_url || '').match(/_(\d+)(?:#|$)/) || [])[1] || e.q.uid;
      if (e.sec !== 'mcq' && e.sec !== 'cmcq' && e.q.options && e.q.options.length && !e.q.options.every(o => /^(right|wrong|true|false)$/i.test(String(o).trim()))) {
        return core.slice(0, 40) + '|' + e.q.options.map(o => String(o).toLowerCase().replace(/[^a-z0-9]+/g, '')).sort().join('|');
      }
      if (core.length < 12 || SST_PICTURE.test(core)) {
        // The same chart comes back in other years under a new id, but with the same solution picture or text.
        const sol = String(e.q.solution_html || '');
        const img = (sol.match(/<img[^>]*src="([^"]+)"/) || [])[1];
        const txt2 = sol.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return 'pic:' + (img || (txt2.length > 40 ? txt2.slice(0, 160) : id));
      }
      return core.slice(0, 160);
    }
    return !txt || txt.includes('[math]') ? 'uid:' + e.q.uid : txt.toLowerCase().replace(/\s+/g, ' ').slice(0, 160);
  }
  const SST_PICTURE = /^(complete|observe|read|study|fill|look|prepare)\b/;
  /* One question type per paper, as the board does: Geography Q.2 is four "odd one out" (or one 4M
     "match the columns"), Q.3 is all right/wrong or all one-sentence. Sets u.only, and for a match
     question turns the unit into 1 × 4M. */
  function pickSstTypes(plan, pool) {
    if (app().streamId !== 'ssc-geog') return;
    const distinct = (sec, test) => new Set(pool.filter(e => e.sec === sec && test(e)).map(dedupeKey)).size;
    for (const u of plan) {
      if (!u.count) continue;
      if (u.sec === 'vsa') {
        const whole = (e) => e.marks >= 4;
        const pair = (e) => !whole(e) && /wrong pair/i.test(e.q.prompt_text), odd = (e) => !whole(e) && !pair(e);
        const types = [odd, pair].filter(t => distinct('vsa', t) >= u.count);
        const fits = u.attempt * u.mark === 4 && distinct('vsa', whole) > 0;
        if (fits && (!types.length || Math.random() < 0.4)) { u.only = whole; u.mark = 4; u.attempt = u.count = 1; }
        else if (types.length) u.only = types[types.length > 1 && Math.random() < 0.25 ? 1 : 0];
        else u.only = (e) => !whole(e);
      } else if (u.sec === 'sa3') {
        u.only = (e) => /reasons?\b/i.test(e.q.prompt_text);
      } else if (u.sec === 'one') {
        const rw = (e) => RW_RE.test(e.q.prompt_text), sent = (e) => !rw(e);
        const nr = distinct('one', rw), n1 = distinct('one', sent);
        if (nr >= u.count && n1 >= u.count) u.only = Math.random() < 0.6 ? rw : sent;
        else if (Math.max(nr, n1) >= u.attempt) u.only = nr >= n1 ? rw : sent;
      }
    }
  }
  // Candidates for a unit, best first: own section and part, questions already worth the unit's mark first.
  function unitCands(pool, u) {
    const c = u.part ? partsCfg(u.sec) : null;
    const home = homeOf(u.sec);
    const list = pool.filter(e => {
      if (e.sec !== u.sec && e.sec !== home) return false;
      if (u.only && !u.only(e)) return false;
      if (c) return (u.part === 'A') === c.A.re.test(poolText(e));
      return true;
    });
    const rank = (e) => (e.sec === u.sec ? 0 : 2) + (Math.abs(e.marks - u.mark) < 0.01 ? 0 : 1)
      + (home && ACTIVITY_RE.test(poolText(e)) ? 4 : 0)
      // In-text prompts and projects are not board questions; use them only when nothing else is left.
      + (isSst() && /intext|project|activit/i.test(e.q.exercise || '') ? 8 : 0);
    return shuffled(list, Math.random).map(e => ({ e, r: rank(e) })).sort((a, b) => a.r - b.r).map(x => x.e);
  }
  // Fills the plan's units from the pool; a short unit hands its missing marks to units that still have questions.
  function generateByPlan(cfg, pool) {
    const plan = cfg.plan.map(u => Object.assign({}, u, { got: [] }));
    pickSstTypes(plan, pool);
    const seen = new Set();
    const cands = plan.map(u => unitCands(pool, u));
    const take = (i) => {
      const u = plan[i];
      while (cands[i].length) {
        const e = cands[i].shift();
        const key = dedupeKey(e);
        if (seen.has(key)) continue;
        seen.add(key);
        u.got.push({ uid: e.q.uid, src: e.src, marks: u.mark, sec: u.sec, part: u.part || undefined });
        return true;
      }
      return false;
    };
    let n = 0;
    for (let i = 0; i < plan.length; i++) {
      while (plan[i].got.length < plan[i].count && n < maxPaperQuestions() && take(i)) n++;
    }
    const scored = (u) => Math.min(u.attempt, u.got.length) * u.mark;
    let missing = Math.round((cfg.target - plan.reduce((a, u) => a + scored(u), 0)) * 10) / 10;
    const shortUnits = plan.filter(u => u.got.length < u.attempt).map(u => unitLabel(u).replace(/ · .*/, ''));
    // Make up missing marks: biggest mark that still fits, from units with questions left.
    for (let guard = 0; missing > 0 && guard < 300 && n < maxPaperQuestions(); guard++) {
      const fit = plan.map((u, i) => ({ u, i })).filter(x => x.u.mark <= missing && cands[x.i].length);
      if (!fit.length) break;
      fit.sort((a, b) => b.u.mark - a.u.mark);
      let done = false;
      for (const { u, i } of fit) {
        if (!take(i)) continue;
        n++;
        // A unit with choices grows its "any" by one; a full compulsory unit stays compulsory.
        if (u.got.length > u.count) u.count = u.got.length;
        if (u.attempt < u.got.length) u.attempt++;
        missing = Math.round((missing - u.mark) * 10) / 10;
        done = true;
        break;
      }
      if (!done) break;
    }
    const items = [];
    for (const s of sections()) for (const u of plan) if (u.sec === s[0]) items.push(...u.got);
    // Notes: "Attempt any N" where a unit prints more questions than count.
    const notes = {}, titles = Object.assign({}, S.paper.secTitles);
    for (const u of plan) {
      if (!u.got.length) continue;
      const note = u.attempt > 0 && u.attempt < u.got.length ? 'Attempt any ' + u.attempt : '';
      if (note) notes[u.key] = note;
      if (u.part) titles[u.key] = partsCfg(u.sec)[u.part].title;
    }
    for (const it of items) if (!it.part) delete it.part;
    // Units that should offer a choice but got no spare question.
    const noChoice = isSst() ? plan.filter(u => u.count > u.attempt && u.got.length <= u.attempt).map(u => unitLabel(u).replace(/ · .*/, '')) : [];
    return { items, notes, titles, shortUnits, noChoice, missing, full: plan.every(u => u.got.length) };
  }
  // Subjects without fixed marks per section: take questions across sections until the marks add up.
  function generateByMarks(cfg, pool) {
    const secs = sections().map(s => s[0]);
    const per = secs.map(k => shuffled(pool.filter(e => e.sec === k && e.marks > 0), Math.random));
    const seen = new Set();
    const items = [];
    let left = cfg.target;
    for (let progress = true; left > 0 && progress && items.length < maxPaperQuestions();) {
      progress = false;
      for (let i = 0; i < per.length && left > 0; i++) {
        const j = per[i].findIndex(e => e.marks <= left + 1e-9 && !seen.has(dedupeKey(e)));
        if (j < 0) continue;
        const e = per[i].splice(j, 1)[0];
        seen.add(dedupeKey(e));
        items.push({ uid: e.q.uid, src: e.src, marks: e.marks, sec: e.sec });
        left = Math.round((left - e.marks) * 10) / 10;
        progress = true;
      }
    }
    items.sort((a, b) => secs.indexOf(a.sec) - secs.indexOf(b.sec));
    return { items, notes: {}, titles: S.paper.secTitles || {}, shortUnits: [], missing: left };
  }

  // How many questions of a unit the chosen chapters hold.
  function unitAvail(cfg, u) {
    let n = 0;
    const c = u.part ? partsCfg(u.sec) : null;
    for (const chId of cfg.chapters) for (const e of chapterPool(chId)) {
      if (e.sec !== u.sec && e.sec !== homeOf(u.sec)) continue;
      if (c) { const a = c.A.re.test(poolText(e)); if ((u.part === 'A') !== a) continue; }
      n++;
    }
    return n;
  }
  function planLine(cfg) {
    const got = cfg.plan ? unitsTotal(cfg.plan) : cfg.target;
    const ok = got === cfg.target;
    return `<span class="${ok ? 'pg-ok' : 'pg-bad'}">= ${fmtM(got)} marks${ok ? '' : ' (target ' + cfg.target + ')'}</span>`;
  }
  function renderMarksPanel(cfg, avail, chRows) {
    const B = boardTotal();
    const quick = Array.from(new Set([20, 25, 30, B].filter(n => n > 0))).sort((a, b) => a - b);
    const qBtns = quick.map(n => `<button class="${cfg.target === n ? 'active' : ''}" onclick="PaperGen.rndTarget(${n})">${n === B ? (isNeet() ? 'NEET ' : 'Board ') + n : n}</button>`).join('');
    let rows;
    if (cfg.plan) {
      rows = cfg.plan.map((u, i) => `<div class="pg-rnd-sec"><span>${esc(unitLabel(u))}<small>${fmtM(u.mark)}M each · ${unitAvail(cfg, u)} available</small></span>
        <span class="pg-rnd-in"><input type="number" min="0" max="${isNeet() ? maxPaperQuestions() : 60}" title="Questions printed" value="${u.count}" oninput="PaperGen.rndUnit(${i},'count',this.value)"><em>any</em><input type="number" min="0" max="${isNeet() ? maxPaperQuestions() : 60}" title="Questions that count (attempt any)" value="${u.attempt}" oninput="PaperGen.rndUnit(${i},'attempt',this.value)"></span></div>`).join('')
        + `<div class="pg-hint pg-rnd-tot">Printed questions · “any” that count · <b id="pgRndTot">${planLine(cfg)}</b></div>`;
    } else {
      rows = sections().map(s => `<div class="pg-rnd-sec"><span>${esc(secInfo(s[0]).name)}<small>${avail[s[0]] || 0} available</small></span></div>`).join('')
        + '<div class="pg-hint pg-rnd-tot">This subject has no fixed marks per section: questions are picked across the sections until they add up to the total.</div>';
    }
    return `<div class="panel pg-random">
      <div class="pg-random-head"><h3>${isNeet() ? 'Random NEET ' + esc(subjectTitle(app().stream, S.subj)) + ' paper' : 'Random board-pattern paper'}</h3>
        <div class="pg-rnd-target"><label>Total marks <input type="number" min="1" max="${isNeet() ? 800 : 300}" value="${cfg.target}" onchange="PaperGen.rndTarget(this.value)"></label><div class="pg-seg">${qBtns}</div></div>
      </div>
      <div class="pg-random-grid">
        <div><div class="pg-lbl">Questions per section</div>${rows}</div>
        <div><div class="pg-lbl">Chapters <button class="pg-link" onclick="PaperGen.rndAll(true)">All</button> · <button class="pg-link" onclick="PaperGen.rndAll(false)">None</button></div><div class="pg-rnd-chs">${chRows}</div></div>
      </div>
      <div class="pg-random-foot"><span class="pg-hint">Source: ${questionSourceLabel(S.source, app().stream)} · ${isNeet() ? esc(subjectTitle(app().stream, S.subj)) + ' pattern scaled to ' : 'board pattern scaled to '}${cfg.target} marks · replaces current selection</span>
        <button class="btn primary" onclick="PaperGen.generateRandom()">Generate ${cfg.target}-mark paper</button></div>
    </div>`;
  }

  /* Step 2 — settings */
  function field(label, inner, cls) { return `<div class="pg-field ${cls || ''}"><label>${label}</label><div class="pg-field-in">${inner}</div></div>`; }
  function radio(name, val, cur, label) { return `<label class="pg-radio"><input type="radio" name="${name}" ${cur === val ? 'checked' : ''} onchange="PaperGen.set('${name}','${val}')"> <span>${label}</span></label>`; }
  function check(key, cur, label) { return `<label class="pg-check-l"><input type="checkbox" ${cur ? 'checked' : ''} onchange="PaperGen.set('${key}',this.checked)"> <span>${label}</span></label>`; }

  // Section header in the Selected list: "8 Q · any 5 · 10M", or per part when the question is split.
  function secSummary(k, its) {
    const notes = S.paper.groupSections ? (S.paper.secNotes || {}) : {};
    if (S.paper.groupSections && hasParts(S.items, k)) {
      let tot = 0;
      const bits = ['A', 'B'].map(p => {
        const pm = its.filter(it => itemPart(it) === p).map(it => Number(it.marks) || 0);
        if (!pm.length) return '';
        const sm = sectionMarks(pm, notes[k + ':' + p]);
        tot += sm.total;
        return '(' + p + ') ' + sm.count + ' Q' + (sm.attempt ? ' any ' + sm.attempt : '');
      }).filter(Boolean);
      return esc(bits.join(' · ') + ' · ' + fmtM(Math.round(tot * 10) / 10) + 'M');
    }
    const sm = sectionMarks(its.map(it => Number(it.marks) || 0), notes[k]);
    return esc(sm.count + ' Q' + (sm.attempt ? ' · any ' + sm.attempt : '') + ' · ' + fmtM(sm.total) + 'M');
  }

  /* Board pattern: "Attempt any N" from the stream's sections, and for SSC split questions the
     (A)/(B) parts: questions matching the part (A) keyword go to (A), the rest to (B). */
  function applyBoardPattern() {
    const notes = Object.assign({}, S.paper.secNotes);
    for (const s of sections()) { const h = attemptHint(s[0]); if (h) notes[s[0]] = h; }
    const titles = Object.assign({}, S.paper.secTitles);
    for (const k of Object.keys(SSC_PARTS[app().streamId] || {})) {
      const c = partsCfg(k);
      const its = S.items.filter(it => it.sec === k);
      if (!its.length) continue;
      for (const it of its) {
        const h = lookup(it.uid);
        const txt = h ? String(h.q.prompt_text || '') + ' ' + String(h.q.prompt_html || '').replace(/<[^>]+>/g, ' ') : '';
        it.part = c.A.re && c.A.re.test(txt) ? 'A' : 'B';
      }
      for (const p of ['A', 'B']) {
        notes[k + ':' + p] = 'Attempt any ' + c[p].any;
        titles[k + ':' + p] = c[p].title;
      }
    }
    S.paper.secNotes = notes;
    S.paper.secTitles = titles;
  }

  // "12 selected · any 8 count · 8 × 2 = 16 marks" under a section's instruction field.
  function secMarksHint(key) {
    const [k, p] = key.split(':');
    const ms = S.items.filter(i => i.sec === k && (!p || itemPart(i) === p)).map(i => Number(i.marks) || 0);
    const note = (S.paper.secNotes || {})[key] || '';
    const sm = sectionMarks(ms, note);
    const asked = attemptOf(note);
    let txt = sm.count + ' selected · ';
    if (sm.attempt) txt += 'any ' + sm.attempt + ' count · ' + (sm.uniform != null ? sm.attempt + ' × ' + fmtM(sm.uniform) + ' = ' : '') + fmtM(sm.total) + ' marks';
    else txt += 'all compulsory · ' + fmtM(sm.total) + ' marks' + (asked ? ' (“any ' + asked + '” needs more than ' + asked + ' questions)' : '');
    return esc(txt);
  }

  function renderSettings() {
    const p = S.paper;
    const isDpp = activeMode === 'dpp';
    const usedSecs = sections().map(s => s[0]).filter(k => S.items.some(i => i.sec === k));
    const secNotes = !isDpp && p.groupSections && usedSecs.length ? usedSecs.map(k =>
      hasParts(S.items, k) ? ['A', 'B'].filter(pp => S.items.some(it => it.sec === k && itemPart(it) === pp)).map(pp => {
        const key = k + ':' + pp, c = partsCfg(k);
        return field(esc(secInfo(k).name) + ' (' + pp + ')', `<input type="text" placeholder="Title, e.g. ${esc(partTitle({}, k, pp))}" value="${esc((p.secTitles || {})[key] || '')}" oninput="PaperGen.setSecTitle('${esc(key)}',this.value)">` +
          `<input type="text" placeholder="e.g. Attempt any ${c && c[pp] ? c[pp].any : 2}" value="${esc((p.secNotes || {})[key] || '')}" oninput="PaperGen.setSecNote('${esc(key)}',this.value)"><div class="pg-hint" id="pgSecM-${esc(key)}">${secMarksHint(key)}</div>`);
      }).join('') :
      field(esc(secInfo(k).name), `<input type="text" placeholder="e.g. ${esc(attemptHint(k) || 'Attempt any 3')}" value="${esc((p.secNotes || {})[k] || '')}" oninput="PaperGen.setSecNote('${esc(k)}',this.value)"><div class="pg-hint" id="pgSecM-${esc(k)}">${secMarksHint(k)}</div>`)).join('') : '';
    const imgBox = (key, label, hint) => {
      const v = profile[key];
      return v ? `<div class="pg-img"><img src="${v}" alt=""><button class="btn sm" onclick="PaperGen.clearImg('${key}')">Remove</button></div>`
        : `<label class="pg-upload"><input type="file" accept="image/*" onchange="PaperGen.upload('${key}',this)"><span class="pg-plus">+</span><span>${label}<small>${hint}</small></span></label>`;
    };
    const t = paperTotals(S.items, S.paper);
    return `<div class="pg-settings">
      <div class="pg-form">
        <div class="pg-group"><div class="pg-group-t">${isDpp ? 'DPP header' : 'Institute'} <small>${isDpp ? 'printed on the DPP' : 'saved on this device for every paper'}</small></div>
          ${field('Institute Header', imgBox('headerImg', 'Upload header / letterhead', 'Wide banner, approx. 190 × 30 mm'))}
          ${field(isDpp ? 'Instructor / institute' : 'Institute Name', `<input type="text" placeholder="e.g. Gyandeep Classes" value="${esc(profile.instituteName)}" oninput="PaperGen.set('instituteName',this.value)">`)}
          ${field('Water Mark', radio('watermark', 'none', profile.watermark, 'None') + radio('watermark', 'logo', profile.watermark, 'Logo') + radio('watermark', 'text', profile.watermark, 'Text'))}
          ${profile.watermark === 'logo' ? field('Logo', imgBox('logoImg', 'Upload logo', 'PNG with transparent background works best')) : ''}
          ${profile.watermark === 'text' ? field('Watermark Text', `<input type="text" placeholder="${esc(profile.instituteName || 'Institute name')}" value="${esc(profile.watermarkText)}" oninput="PaperGen.set('watermarkText',this.value)">`) : ''}
          ${isDpp ? '' : field('Border', radio('border', 'yes', profile.border ? 'yes' : 'no', 'With Border') + radio('border', 'no', profile.border ? 'yes' : 'no', 'Without Border'))}
          ${field('Option display', radio('optStyle', 'alpha', profile.optStyle, '(A) (B) (C) (D)') + radio('optStyle', 'num', profile.optStyle, '(1) (2) (3) (4)'))}
        </div>
        <div class="pg-group"><div class="pg-group-t">${isDpp ? 'DPP details' : 'Test details'}</div>
          ${field('Test Name', `<input type="text" placeholder="e.g. Unit Test 1 — Rotational Dynamics" value="${esc(p.testName)}" oninput="PaperGen.set('testName',this.value)">`)}
          ${!isDpp && !isCet() && !isNeet() ? field('Standard', `<select onchange="PaperGen.set('std',this.value)">${['XII', 'XI', 'X', 'IX', ''].map(s => `<option value="${s}" ${p.std === s ? 'selected' : ''}>${s || '— hide —'}</option>`).join('')}</select>`) : ''}
          ${field('Subject', `<input type="text" value="${esc(p.subjectLabel)}" oninput="PaperGen.set('subjectLabel',this.value)">`)}
          ${isDpp ? '' : field('Date', `<input type="date" value="${esc(p.date)}" onchange="PaperGen.set('date',this.value)">`)}
          ${isDpp ? '' : field('Time', `<input type="text" placeholder="3 Hours" value="${esc(p.duration)}" oninput="PaperGen.set('duration',this.value)">`)}
          ${isDpp ? '' : field('', check('hideDateTime', p.hideDateTime, 'Hide Date &amp; Time'))}
          ${isDpp ? '' : field('Total Marks', `<div class="pg-static"><span id="pgTotalM">${fmtM(t.marks)}</span> <small>(${t.count} questions — change marks in “Selected”)</small></div>`)}
        </div>
        <div class="pg-group"><div class="pg-group-t">Layout</div>
          ${field('Number Start', `<select onchange="PaperGen.set('numStart',this.value)">${Array.from({ length: 30 }, (_, i) => i + 1).map(n => `<option ${Number(p.numStart) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
          ${isDpp ? '' : field('Paper Set', `<div class="pg-sets">${[1, 2, 3, 4].map(n => `<button class="pg-set ${Number(p.paperSet) === n ? 'active' : ''}" onclick="PaperGen.set('paperSet',${n})">${String.fromCharCode(64 + n)}</button>`).join('')}</div><div class="pg-hint">Set A keeps your order. Sets B–D shuffle questions inside each section${p.shuffleOpts ? ' and MCQ options' : ''}.</div>`)}
          ${isDpp ? '<div class="pg-hint">DPP exports use the clean, two-column template with continuous question numbering.</div>' : `<div class="pg-checks">
            ${isCet() ? '' : check('groupSections', p.groupSections, 'Board sections (A/B/C/D)')}
            ${check('twoCol', p.twoCol, '2 Column')}
            ${check('hideMarks', p.hideMarks, 'Hide marks')}
            ${check('shuffleOpts', p.shuffleOpts, 'Shuffle MCQ options (Sets B–D)')}
          </div>`}
          ${hindiAllowed() ? field('Paper Language', `<select onchange="PaperGen.set('lang',this.value)"><option value="en" ${paperLang(p) === 'en' ? 'selected' : ''}>English</option><option value="hi" ${paperLang(p) === 'hi' ? 'selected' : ''}>हिंदी (Hindi medium)</option></select><div class="pg-hint">${hindiHint()}</div>`) : ''}
          ${field('Text Size', `<select onchange="PaperGen.set('density',this.value)">${[['normal', 'Normal'], ['compact', 'Compact'], ['tight', 'Extra compact']].map(([v, l]) => `<option value="${v}" ${(p.density || 'normal') === v ? 'selected' : ''}>${l}</option>`).join('')}</select><div class="pg-hint">Compact uses smaller text, tighter spacing and smaller diagrams.</div>`)}
          ${field('Fit to Pages', `<select onchange="PaperGen.set('pages',Number(this.value))">${[0, 1, 2, 3, 4, 5, 6, 8].map(n => `<option value="${n}" ${Number(p.pages || 0) === n ? 'selected' : ''}>${n ? n + (n > 1 ? ' pages' : ' page') : 'Auto'}</option>`).join('')}</select><div class="pg-hint">Shrinks text and diagrams step by step until the paper fits in this many pages.</div>`)}
          ${secNotes ? `<div class="pg-sub-t">Section instructions <button class="pg-link" onclick="PaperGen.fillBoardNotes()" title="Fill “Attempt any N” for every section from the board pattern">Use board pattern</button></div><div class="pg-hint">Write “Attempt any N” and only N questions count towards the marks. To split a question into (A) and (B), pick the part for each question in “Selected”.</div>${secNotes}` : ''}
          ${isDpp ? '' : field('General Instructions', `<textarea rows="5" oninput="PaperGen.set('instructions',this.value)">${esc(p.instructions)}</textarea><div class="pg-hint">One instruction per line. Leave empty to hide.</div>`)}
          ${isDpp ? '' : field('Remark', `<textarea rows="2" placeholder="Optional note printed below the instructions" oninput="PaperGen.set('remark',this.value)">${esc(p.remark)}</textarea>`)}
          ${isDpp ? '' : field('Wishing Text', `<input type="text" placeholder="Wish you all the best" value="${esc(profile.wishText)}" oninput="PaperGen.set('wishText',this.value)">`)}
        </div>
      </div>
      <div class="pg-preview-col">
        <div class="pg-preview-head"><span>Live preview · ${isDpp ? 'Daily Practice Paper' : 'Question Paper'}</span><button class="btn sm" onclick="PaperGen.exportDoc('qp','preview')" title="Open full preview">⤢ Full preview</button></div>
        <div class="pg-preview" id="pgPreview"><iframe id="pgPreviewFrame" title="Paper preview" sandbox="allow-scripts allow-same-origin"></iframe></div>
      </div>
    </div>`;
  }

  let previewTimer = null;
  function schedulePreview(now) {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, now ? 30 : 450);
  }
  async function updatePreview() {
    const frame = document.getElementById('pgPreviewFrame');
    if (!frame || !S) return;
    await withTextbook(S.items, S.paper);
    const ctx = makeCtx(S.items, S.paper);
    frame.srcdoc = buildDoc('qp', ctx, { preview: true });
    fitPreview();
  }
  function fitPreview() {
    const wrap = document.getElementById('pgPreview');
    const frame = document.getElementById('pgPreviewFrame');
    if (!wrap || !frame) return;
    const W = 830; // one A4 page (210mm ≈ 794px) plus a little room
    const scale = Math.min(1, wrap.clientWidth / W);
    frame.style.width = W + 'px';
    frame.style.height = Math.ceil(wrap.clientHeight / scale) + 'px';
    frame.style.transform = 'scale(' + scale + ')';
  }
  window.addEventListener('resize', () => { if (document.getElementById('pgPreviewFrame')) fitPreview(); });

  /* Step 3 — download */
  function renderDownload() {
    const t = paperTotals(S.items, S.paper);
    const p = S.paper;
    const isDpp = activeMode === 'dpp';
    const card = (kind, title, sub, icon) => `<div class="pg-dl">
      <div class="pg-dl-ic">${icon}</div>
      <div class="pg-dl-txt"><b>${title}</b><span>${sub}</span></div>
      <div class="pg-dl-act"><button class="btn sm primary" onclick="PaperGen.exportDoc('${kind}','pdf')">${app().ICONS.download} PDF</button><button class="btn sm" onclick="PaperGen.exportDoc('${kind}','html')" title="Download printable HTML file">HTML</button></div>
    </div>`;
    const icQ = '<svg class="icon-svg" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>';
    const icK = '<svg class="icon-svg" viewBox="0 0 24 24"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>';
    const icS = app().ICONS.book;
    return `
      <div class="panel pg-summary">
        <div><div class="pg-sum-t">${esc(p.testName || 'Untitled test')}</div>
        <div class="pg-sum-m">${esc(profile.instituteName || 'No institute name set')} · ${esc(p.subjectLabel)} · ${t.count} questions${isDpp ? '' : ' · ' + fmtM(t.marks) + ' marks · Set ' + String.fromCharCode(64 + (Number(p.paperSet) || 1)) + (p.hideDateTime ? '' : ' · ' + esc(fmtDate(p.date)))}</div></div>
        <button class="btn sm" onclick="PaperGen.go('settings')">Edit details</button>
      </div>
      <div class="pg-dls">
        ${card('qp', 'Question Paper', isDpp ? 'Two-column DPP layout with continuous question numbering' : 'Board-style paper with your header, logo &amp; instructions', icQ)}
        ${card('key', 'Answer Key', 'MCQ answers table + question/marks list for checking', icK)}
        ${card('sol', 'Full Solutions', 'Every question with its worked solution, for teachers', icS)}
      </div>
      <div class="pg-dl-foot">
        ${check('saveOnDownload', p.saveOnDownload, 'Save to My Papers when downloading')}
        <button class="btn sm" onclick="PaperGen.save()">${S.editingId ? 'Update saved paper' : 'Save now'}</button>
        <button class="btn sm" onclick="PaperGen.newPaper()">Start new ${activeMode === 'dpp' ? 'DPP' : 'paper'}</button>
      </div>
      <div class="pg-tip">PDF opens a print-ready page. Choose <b>Save as PDF</b> as the printer. On mobile use <b>Share → Print → Save as PDF</b> if the dialog doesn’t appear.</div>
      ${renderMyPapers()}`;
  }

  function renderMyPapers() {
    const papers = loadPapers();
    if (!papers.length) return `<div class="sec-head pg-sechead"><span>My Papers</span></div><div class="panel pg-note">Saved papers appear here so you can re-download or edit them later.</div>`;
    const rows = papers.map(rec => {
      const here = rec.stream === S.sid;
      const d = new Date(rec.updatedAt || rec.createdAt);
      const when = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      const acts = here
        ? `<button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','qp')">Paper</button><button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','key')">Key</button><button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','sol')">Solutions</button><button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','edit')">Edit</button><button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','dup')">Duplicate</button>`
        : `<button class="btn sm" onclick="PaperGen.paperAct('${rec.id}','open')">Open in ${esc(rec.streamName || rec.stream)}</button>`;
      return `<div class="pg-paper ${S.editingId === rec.id ? 'is-cur' : ''}">
        <div class="pg-paper-main"><div class="pg-paper-t">${esc(rec.title)}</div>
          <div class="pg-paper-m"><span>${esc(rec.streamName || rec.stream)}</span><span>${when}</span><span class="tag marks">${fmtM(rec.marks)} Marks</span><span>${rec.count} Qs</span></div></div>
        <div class="pg-paper-act">${acts}<button class="btn sm pg-del" title="Delete" onclick="PaperGen.paperAct('${rec.id}','del')">✕</button></div>
      </div>`;
    }).join('');
    return `<div class="sec-head pg-sechead"><span>My Papers</span><span class="mono">${papers.length}</span></div><div class="pg-papers">${rows}</div>`;
  }

  /* ───────────── actions ───────────── */
  function updateCounters() {
    const t = paperTotals(S.items, S.paper);
    const c = document.getElementById('pgCount'), m = document.getElementById('pgMarks');
    if (c) c.textContent = t.count;
    if (m) m.textContent = fmtM(t.marks);
    const foot = document.querySelector('.pg-footer');
    if (foot) foot.outerHTML = footerBar();
  }

  function addItem(q, src) {
    if (S.items.length >= maxPaperQuestions()) { toast('A paper can have at most ' + maxPaperQuestions() + ' questions.', 'err'); return false; }
    const it = makeItem(q, src);
    S.items.push(it);
    // Social Studies: a hand-picked section gets the board's "Attempt any N" (it only counts once more
    // than N are picked). A note the teacher typed or cleared is left alone.
    if (isSst() && activeMode !== 'dpp') {
      const notes = S.paper.secNotes || (S.paper.secNotes = {});
      const hint = attemptHint(it.sec);
      if (hint && notes[it.sec] === undefined) notes[it.sec] = hint;
    }
    return true;
  }

  const PaperGen = {
    render(main) { render(main, 'paper'); },
    renderDpp(main) { render(main, 'dpp'); },
    refresh() { rerender(); },
    go(step) {
      if (step !== 'select' && !S.items.length) { toast('Select at least one question first.', 'err'); return; }
      if (step === 'settings' && !S.paper.testName) {
        const st = app().stream;
        const chs = new Set(S.items.map(i => (lookup(i.uid) || {}).q).filter(Boolean).map(q => q.chapter_id));
        S.paper.testName = isCet() ? 'MHT CET Practice Paper — ' + (st.name || subjectTitle(st, S.subj))
          : isNeet() ? 'NEET Practice Paper — ' + subjectTitle(st, S.subj)
          : chs.size === 1 ? chapterName(Array.from(chs)[0]).replace(/^\d+\.\s*/, '') + ' — Test'
            : subjectTitle(st, S.subj) + ' Test';
      }
      S.ui.step = step;
      persistDraft();
      rerender();
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    setSubj(k) {
      S.subj = k; S.ui.openCh = null; S.ui.shown = PAGE_SIZE;
      S.paper.subjectLabel = subjectTitle(app().stream, k);
      persistDraft(); rerender();
    },
    setSource(k) { S.source = k; S.ui.shown = PAGE_SIZE; S.ui.filters.year = 'all'; persistDraft(); rerender(); },
    openCh(id) { S.ui.openCh = id; S.ui.shown = PAGE_SIZE; rerender(); window.scrollTo({ top: 0, behavior: 'instant' }); },
    openSelected() { if (S.ui.step !== 'select') S.ui.step = 'select'; PaperGen.openCh('__sel'); },
    more() { S.ui.shown += PAGE_SIZE; rerender(); },
    filter(k, v) {
      S.ui.filters[k] = v;
      S.ui.shown = PAGE_SIZE;
      if (k === 'search') {
        clearTimeout(PaperGen._st);
        PaperGen._st = setTimeout(() => {
          rerender();
          const inp = document.querySelector('.pg-filters input[type=search]');
          if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
        }, 260);
        return;
      }
      rerender();
    },
    toggle(ev, el) {
      if (ev && ev.target && ev.target.closest('a')) return;
      const uid = el.dataset.uid;
      const ix = S.items.findIndex(i => i.uid === uid);
      if (ix >= 0) { S.items.splice(ix, 1); el.classList.remove('is-sel'); }
      else {
        const h = lookup(uid);
        if (!h || !addItem(h.q, h.src)) return;
        el.classList.add('is-sel');
      }
      persistDraft();
      updateCounters();
    },
    selectVisible(on) {
      const list = filteredPool(S.ui.openCh).slice(0, S.ui.shown);
      if (on) { for (const e of list) if (!isSelected(e.q.uid) && !addItem(e.q, e.src)) break; }
      else { const ids = new Set(list.map(e => e.q.uid)); S.items = S.items.filter(i => !ids.has(i.uid)); }
      persistDraft(); rerender();
    },
    clearAll() {
      if (!confirm('Remove all ' + S.items.length + ' selected questions?')) return;
      S.items = []; persistDraft(); rerender();
    },
    setMarks(i, v) {
      const it = S.items[i]; if (!it) return;
      it.marks = Number(v) || 1;
      if (it.src === 'tb' && !homeOf(it.sec)) { const h = lookup(it.uid); if (h) it.sec = secFor(h.q, 'tb', it.marks); }
      persistDraft(); rerender();
    },
    move(i, d) {
      const j = i + d;
      // move within the same section only, so the visible order changes
      const sec = S.items[i] && S.items[i].sec;
      let k = j;
      while (k >= 0 && k < S.items.length && S.items[k].sec !== sec) k += d;
      if (k < 0 || k >= S.items.length) return;
      const t = S.items[i]; S.items[i] = S.items[k]; S.items[k] = t;
      persistDraft(); rerender();
    },
    remove(i) { S.items.splice(i, 1); persistDraft(); rerender(); },

    toggleRandom() { S.ui.randomOpen = !S.ui.randomOpen; rerender(); },
    rndCount(k, v) { ensureRandomCfg().counts[k] = Math.max(0, Math.min(isCet() || isNeet() ? maxPaperQuestions() : 60, parseInt(v, 10) || 0)); },
    rndCh(id, on) { const c = ensureRandomCfg(); if (on) c.chapters.add(id); else c.chapters.delete(id); },
    rndAll(on) { const c = ensureRandomCfg(); c.chapters = new Set(on ? app().stream.subjects[S.subj].meta.map(m => m.id) : []); rerender(); },
    rndPreset(p) { const c = ensureRandomCfg(); c.preset = p; c.counts = p === 'board' ? boardBlueprint() : chapterTestBlueprint(); rerender(); },
    rndTarget(v) { const c = ensureRandomCfg(); setTarget(c, v); rerender(); },
    rndUnit(i, field, v) {
      const c = ensureRandomCfg();
      const u = c.plan && c.plan[i];
      if (!u) return;
      u[field] = Math.max(0, Math.min(isNeet() ? maxPaperQuestions() : 60, parseInt(v, 10) || 0));
      const el = document.getElementById('pgRndTot');
      if (el) el.innerHTML = planLine(c);
    },
    generateRandom() {
      const c = ensureRandomCfg();
      if (!c.chapters.size) { toast('Pick at least one chapter.', 'err'); return; }
      if (S.source !== 'pyq' && !tbLoaded()) { toast('Textbook questions are still loading…', 'err'); return; }
      const pool = [];
      for (const chId of c.chapters) pool.push(...chapterPool(chId));
      if (activeMode !== 'dpp') {
        const r = c.plan ? generateByPlan(c, pool) : generateByMarks(c, pool);
        if (!r.items.length) { toast('No questions found for that selection.', 'err'); return; }
        S.items = r.items;
        if (!isCet() && !isNeet()) S.paper.groupSections = true;
        S.paper.secNotes = r.notes;
        S.paper.secTitles = r.titles;
        if (isSst()) setSstInstructions(S.paper, !!r.full);
        S.ui.randomOpen = false;
        S.ui.openCh = '__sel';
        persistDraft(); rerender();
        const got = paperTotals(S.items, S.paper).marks;
        const few = r.noChoice && r.noChoice.length ? ' No “attempt any” choice in ' + r.noChoice.join(', ') + ': the chosen chapters have too few questions.' : '';
        if (got === c.target) toast('Generated a ' + got + '-mark paper (' + S.items.length + ' questions).' + few, few ? 'err' : 'ok');
        else toast('Only ' + got + ' of ' + c.target + ' marks possible with the chosen chapters' + (r.shortUnits.length ? ' — short: ' + r.shortUnits.join(', ') : '') + '.', 'err');
        return;
      }
      const items = [];
      const seenText = new Set();
      let short = 0;
      for (const s of sections()) {
        const want = c.counts[s[0]] || 0;
        if (!want) continue;
        const cand = shuffled(pool.filter(e => e.sec === s[0]), Math.random);
        let got = 0;
        for (const e of cand) {
          if (got >= want || items.length >= maxPaperQuestions()) break;
          // Math-only stems all read "[math]" as text, so dedupe those by id instead.
          const txt = String(e.q.prompt_text || '');
          const key = !txt || txt.includes('[math]') ? 'uid:' + e.q.uid : txt.toLowerCase().replace(/\s+/g, ' ').slice(0, 160);
          if (seenText.has(key)) continue;
          seenText.add(key);
          items.push({ uid: e.q.uid, src: e.src, marks: e.marks, sec: e.sec });
          got++;
        }
        short += Math.max(0, want - got);
      }
      if (!items.length) { toast('No questions found for that selection.', 'err'); return; }
      S.items = items;
      if (c.preset === 'board') { S.paper.secNotes = {}; applyBoardPattern(); }
      S.ui.randomOpen = false;
      S.ui.openCh = '__sel';
      persistDraft(); rerender();
      toast('Generated ' + items.length + ' questions' + (short ? ' (' + short + ' short — not enough in the chosen chapters)' : '') + '.', short ? 'err' : 'ok');
    },

    set(key, val) {
      if (PROFILE_FIELDS.includes(key)) {
        if (key === 'border') val = val === 'yes' || val === true;
        profile[key] = val;
        writeJSON(PROFILE_KEY, profile);
      } else {
        if (key === 'lang') swapLangDefaults(S.paper, val === 'hi' ? 'hi' : 'en');
        S.paper[key] = val;
        persistDraft();
      }
      const structural = ['watermark', 'paperSet', 'groupSections', 'shuffleOpts', 'saveOnDownload', 'lang'];
      if (structural.includes(key) && S.ui.step === 'settings') { rerender(); return; }
      if (S.ui.step === 'settings') schedulePreview();
    },
    fillBoardNotes() {
      applyBoardPattern();
      persistDraft();
      rerender();
    },
    setPart(i, v) {
      const it = S.items[i];
      if (!it) return;
      const home = homeOf(it.sec);
      if (v === 'X') {
        const x = extraOf(it.sec);
        if (x) { it.sec = x; delete it.part; }
      } else {
        if (home) it.sec = home;
        if (v === 'A' || v === 'B') it.part = v; else delete it.part;
      }
      persistDraft();
      rerender();
    },
    setSecTitle(key, v) {
      S.paper.secTitles = Object.assign({}, S.paper.secTitles, { [key]: v });
      persistDraft();
      schedulePreview();
    },
    setSecNote(k, v) {
      S.paper.secNotes = Object.assign({}, S.paper.secNotes, { [k]: v });
      persistDraft();
      // Update the marks shown in the form without re-rendering it (keeps focus in the input).
      const h = document.getElementById('pgSecM-' + k);
      if (h) h.innerHTML = secMarksHint(k);
      const tm = document.getElementById('pgTotalM');
      if (tm) tm.textContent = fmtM(paperTotals(S.items, S.paper).marks);
      const pm = document.getElementById('pgMarks');
      if (pm) pm.textContent = fmtM(paperTotals(S.items, S.paper).marks);
      schedulePreview();
    },
    async upload(key, input) {
      const file = input.files && input.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) { toast('Please choose an image file.', 'err'); return; }
      try {
        const data = await resizeImage(file, key === 'headerImg' ? 1600 : 700);
        if (data.length > 1400000) { toast('Image is too large even after resizing. Try a smaller file.', 'err'); return; }
        profile[key] = data;
        if (key === 'logoImg' && profile.watermark === 'none') profile.watermark = 'logo';
        if (writeJSON(PROFILE_KEY, profile)) toast('Image added.', 'ok');
      } catch (_) { toast('Could not read that image.', 'err'); }
      rerender();
    },
    clearImg(key) { profile[key] = ''; writeJSON(PROFILE_KEY, profile); rerender(); },

    exportDoc(kind, mode) {
      if (mode === 'preview') {
        const w = window.open('', '_blank');
        if (!w) { toast('Allow pop-ups to open the full preview.', 'err'); return; }
        withTextbook(S.items, S.paper).then(() => { w.document.open(); w.document.write(buildDoc(kind, makeCtx(S.items, S.paper), { autoprint: false })); w.document.close(); });
        return;
      }
      exportDoc(kind, mode).then(() => { if (S.ui.step === 'download' && S.paper.saveOnDownload) rerender(); });
    },
    save() { savePaper(false); },
    newPaper() {
      const label = activeMode === 'dpp' ? 'DPP' : 'paper';
      if (S.items.length && !confirm('Start a new ' + label + '? Your current selection will be cleared (saved papers are kept).')) return;
      S.items = []; S.editingId = null;
      S.paper = newPaperSettings(subjectTitle(app().stream, S.subj));
      S.ui.step = 'select'; S.ui.openCh = null;
      persistDraft(); rerender();
    },
    paperAct(id, act) {
      const papers = loadPapers();
      const rec = papers.find(p => p.id === id);
      if (!rec) return;
      if (act === 'del') {
        if (!confirm('Delete “' + rec.title + '”?')) return;
        writeJSON(PAPERS_KEY, papers.filter(p => p.id !== id));
        if (S.editingId === id) { S.editingId = null; persistDraft(); }
        rerender();
        return;
      }
      if (act === 'open') { pendingOpen = { id, mode: 'download' }; window.openStream(rec.stream, 'paper'); return; }
      if (act === 'edit' || act === 'dup') {
        loadIntoDraft(rec, act === 'dup');
        S.ui.step = 'select'; S.ui.openCh = '__sel';
        rerender();
        toast(act === 'dup' ? 'Duplicated — edit and save as a new paper.' : 'Loaded for editing.', 'ok');
        return;
      }
      const paper = Object.assign(newPaperSettings(subjectTitle(app().stream, rec.subj)), rec.paper || {});
      exportDoc(act, 'pdf', rec.items, paper);
    }
  };

  window.PaperGen = PaperGen;
})();
