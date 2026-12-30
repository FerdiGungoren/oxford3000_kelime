// Oxford Kelime Ustası — Core Application Logic
(function () {
  "use strict";

  const STORAGE_KEY = "oxford_kelime_progress_v1";
  const CUSTOM_WORDS_KEY = "oxford_kelime_custom_words_v1";
  const SETTINGS_KEY = "oxford_kelime_settings_v1";

  const LEVEL_META = {
    A1: { title: "Başlangıç (Elementary)", desc: "Günlük hayatta en sık kullanılan temel kelimeler" },
    A2: { title: "Temel (Pre-Intermediate)", desc: "Günlük sohbet, alışveriş, iş ve seyahat kelimeleri" },
    B1: { title: "Orta (Intermediate)", desc: "Fikir belirtme, dizi/video ve bağımsız iletişim kelimeleri" },
    B2: { title: "İyi Orta (Upper-Intermediate)", desc: "Akıcı tartışma, haber, iş ve akademik kelimeler" },
    C1: { title: "İleri (Advanced — Oxford 5000)", desc: "Üst düzey akademik, profesyonel ve edebi kelimeler" }
  };

  const LEVELS = ["A1", "A2", "B1", "B2", "C1"];

  // ==================== STATE ====================
  let wordBank = { A1: [], A2: [], B1: [], B2: [], C1: [] };
  let progress = loadJSON(STORAGE_KEY, {});
  let customWords = loadJSON(CUSTOM_WORDS_KEY, []);
  let settings = loadJSON(SETTINGS_KEY, { sound: true });

  let activeLevel = "A1";
  let activeBucketFilter = null; // null (all) | "green" | "yellow" | "red"
  let studyQueue = []; // array of { word, isRequeue }
  let currentItem = null;
  let hintCount = 0;
  let isAnswered = false;
  let inspectedBucket = "green";

  // ==================== INIT ====================
  function init() {
    buildWordBank();
    updateSoundUI();
    bindEvents();
    renderHome();
  }

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveProgress() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  }

  function saveCustomWords() {
    localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(customWords));
  }

  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  function buildWordBank() {
    wordBank = { A1: [], A2: [], B1: [], B2: [], C1: [] };
    const sources = [
      window.OXFORD_WORDS_A1_A2 || {},
      window.OXFORD_WORDS_B1_C1 || {},
      window.OXFORD_WORDS_B1_C1_PART2 || {}
    ];

    const seenPerLevel = { A1: new Set(), A2: new Set(), B1: new Set(), B2: new Set(), C1: new Set() };

    sources.forEach((src) => {
      LEVELS.forEach((lvl) => {
        if (!Array.isArray(src[lvl])) return;
        src[lvl].forEach((entry) => {
          const en = String(entry[0] || "").trim().toLowerCase();
          const tr = String(entry[1] || "").trim();
          const pos = String(entry[2] || "kelime").trim();
          if (!en || !tr) return;
          const dedupKey = `${en}__${pos}`;
          if (seenPerLevel[lvl].has(dedupKey)) return;
          seenPerLevel[lvl].add(dedupKey);
          wordBank[lvl].push({
            id: `${lvl}:${en}:${wordBank[lvl].length}`,
            level: lvl,
            en,
            tr,
            pos
          });
        });
      });
    });

    // Merge user-added custom words
    customWords.forEach((cw) => {
      if (!wordBank[cw.level]) return;
      wordBank[cw.level].push({
        id: cw.id || `${cw.level}:${cw.en}:custom_${Date.now()}`,
        level: cw.level,
        en: cw.en.trim().toLowerCase(),
        tr: cw.tr.trim(),
        pos: (cw.pos || "kelime").trim(),
        custom: true
      });
    });
  }

  // ==================== MASTERY BUCKET CALCULATION ====================
  // Classifies a word into "unseen" | "green" | "yellow" | "red" based on correct / wrong / skipped ratio
  function getWordStats(wordId) {
    return (
      progress[wordId] || {
        correct: 0,
        wrong: 0,
        skipped: 0,
        lastResult: null,
        updatedAt: 0
      }
    );
  }

  function getWordBucket(wordId) {
    const st = progress[wordId];
    if (!st) return "unseen";
    const total = st.correct + st.wrong + st.skipped;
    if (total === 0) return "unseen";

    const ratio = st.correct / total;

    // First-try clean answer -> Green
    if (st.wrong === 0 && st.skipped === 0 && st.correct >= 1 && !st.usedHeavyHint) {
      return "green";
    }
    // High accuracy (>= 70%) with at least 2 correct and latest attempt was correct -> Green
    if (ratio >= 0.7 && st.correct >= 2 && st.lastResult === "correct") {
      return "green";
    }
    // Zero correct, or low accuracy (< 40%), or missed latest with < 60% accuracy -> Red
    if (st.correct === 0 || ratio < 0.4 || (st.lastResult !== "correct" && ratio < 0.6)) {
      return "red";
    }
    // Middle zone -> Yellow
    return "yellow";
  }

  function getLevelCounts(lvl) {
    const counts = { total: wordBank[lvl].length, green: 0, yellow: 0, red: 0, unseen: 0 };
    wordBank[lvl].forEach((w) => {
      counts[getWordBucket(w.id)]++;
    });
    return counts;
  }

  // ==================== NORMALIZATION & SYNONYM CHECK ====================
  function normalizeEnglish(str) {
    return String(str || "")
      .trim()
      .replace(/İ/g, "i")
      .replace(/I/g, "i")
      .replace(/ı/g, "i")
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function splitGlosses(tr) {
    return tr
      .toLowerCase()
      .replace(/\([^)]*\)/g, "")
      .split(/[,;/]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
  }

  function isValidSynonymForPrompt(typedEn, targetWord) {
    if (!typedEn || typedEn === targetWord.en) return false;
    const targetGlosses = new Set(splitGlosses(targetWord.tr));
    if (targetGlosses.size === 0) return false;

    for (const lvl of LEVELS) {
      for (const w of wordBank[lvl]) {
        if (w.en === typedEn && w.id !== targetWord.id) {
          const wGlosses = splitGlosses(w.tr);
          if (wGlosses.some((g) => targetGlosses.has(g))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // ==================== SPEECH (TTS) ====================
  function speakEnglish(text) {
    if (!settings.sound || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "en-US";
      utter.rate = 0.94;
      window.speechSynthesis.speak(utter);
    } catch (_) {
      // Ignore speech synthesis errors on unsupported browsers
    }
  }

  function updateSoundUI() {
    const icon = document.getElementById("soundIcon");
    if (icon) icon.textContent = settings.sound ? "🔊" : "🔇";
  }

  // ==================== HOME VIEW RENDER ====================
  function renderHome() {
    const grid = document.getElementById("levelsGrid");
    const globalStatsEl = document.getElementById("globalStats");
    grid.innerHTML = "";

    let gTotal = 0;
    let gGreen = 0;
    let gYellow = 0;
    let gRed = 0;

    LEVELS.forEach((lvl) => {
      const c = getLevelCounts(lvl);
      gTotal += c.total;
      gGreen += c.green;
      gYellow += c.yellow;
      gRed += c.red;

      const pGreen = c.total ? ((c.green / c.total) * 100).toFixed(1) : 0;
      const pYellow = c.total ? ((c.yellow / c.total) * 100).toFixed(1) : 0;
      const pRed = c.total ? ((c.red / c.total) * 100).toFixed(1) : 0;

      const card = document.createElement("button");
      card.type = "button";
      card.className = "level-card";
      card.innerHTML = `
        <div class="level-card-top">
          <span class="level-tag">${lvl}</span>
          <span class="level-total">${c.total} Kelime</span>
        </div>
        <div class="level-name">${LEVEL_META[lvl].title}</div>
        <div class="level-desc">${LEVEL_META[lvl].desc}</div>
        <div class="stacked-bar" title="Yeşil: ${c.green} • Sarı: ${c.yellow} • Kırmızı: ${c.red}">
          <div class="bar-seg-green" style="width: ${pGreen}%"></div>
          <div class="bar-seg-yellow" style="width: ${pYellow}%"></div>
          <div class="bar-seg-red" style="width: ${pRed}%"></div>
        </div>
        <div class="level-mini-boxes">
          <span class="mini-pill green">🟢 ${c.green}</span>
          <span class="mini-pill yellow">🟡 ${c.yellow}</span>
          <span class="mini-pill red">🔴 ${c.red}</span>
        </div>
      `;
      card.addEventListener("click", () => openLevel(lvl, null));
      grid.appendChild(card);
    });

    globalStatsEl.innerHTML = `
      <div class="g-stat">
        <div class="g-stat-val" style="color:#34d399">${gGreen}</div>
        <div class="g-stat-lbl">🟢 Biliyor</div>
      </div>
      <div class="g-stat">
        <div class="g-stat-val" style="color:#fbbf24">${gYellow}</div>
        <div class="g-stat-lbl">🟡 Orta</div>
      </div>
      <div class="g-stat">
        <div class="g-stat-val" style="color:#f87171">${gRed}</div>
        <div class="g-stat-lbl">🔴 Bilmiyor</div>
      </div>
      <div class="g-stat">
        <div class="g-stat-val">${gTotal}</div>
        <div class="g-stat-lbl">Toplam</div>
      </div>
    `;
  }

  // ==================== QUEUE & STUDY FLOW ====================
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function openLevel(lvl, bucketFilter) {
    activeLevel = lvl;
    activeBucketFilter = bucketFilter || null;

    document.getElementById("homeView").classList.remove("active");
    document.getElementById("studyView").classList.add("active");

    buildStudyQueue();
    updateStudyHeaderAndBoxes();
    showNextWord();
  }

  function buildStudyQueue() {
    const allWords = wordBank[activeLevel] || [];

    if (activeBucketFilter) {
      const filtered = shuffle(allWords.filter((w) => getWordBucket(w.id) === activeBucketFilter));
      studyQueue = filtered.map((word) => ({ word, isRequeue: false }));
      return;
    }

    // Smart priority order when studying full class:
    // Mix Red & Yellow words near the front alongside Unseen words, and keep Green words at the end
    const redWords = shuffle(allWords.filter((w) => getWordBucket(w.id) === "red"));
    const yellowWords = shuffle(allWords.filter((w) => getWordBucket(w.id) === "yellow"));
    const unseenWords = shuffle(allWords.filter((w) => getWordBucket(w.id) === "unseen"));
    const greenWords = shuffle(allWords.filter((w) => getWordBucket(w.id) === "green"));

    // Interleave review words smoothly with unseen words
    const combined = [];
    let rIdx = 0;
    let yIdx = 0;
    let uIdx = 0;

    while (rIdx < redWords.length || yIdx < yellowWords.length || uIdx < unseenWords.length) {
      if (rIdx < redWords.length) combined.push(redWords[rIdx++]);
      if (uIdx < unseenWords.length) combined.push(unseenWords[uIdx++]);
      if (uIdx < unseenWords.length) combined.push(unseenWords[uIdx++]);
      if (yIdx < yellowWords.length) combined.push(yellowWords[yIdx++]);
      if (uIdx < unseenWords.length) combined.push(unseenWords[uIdx++]);
    }

    greenWords.forEach((w) => combined.push(w));
    studyQueue = combined.map((word) => ({ word, isRequeue: false }));
  }

  function updateStudyHeaderAndBoxes() {
    const counts = getLevelCounts(activeLevel);
    document.getElementById("activeLevelBadge").textContent = activeLevel;

    const bucketNames = {
      green: "🟢 Biliyor Kutusu Tekrarı",
      yellow: "🟡 Orta Kutusu Tekrarı",
      red: "🔴 Bilmiyor Kutusu Tekrarı",
      unseen: "⚪ Yeni Kelimeler"
    };

    document.getElementById("activeModeTitle").textContent = activeBucketFilter
      ? `${activeLevel} — ${bucketNames[activeBucketFilter]}`
      : `${activeLevel} Sınıfı Çalışması`;

    const resetFilterBtn = document.getElementById("resetFilterBtn");
    resetFilterBtn.classList.toggle("hidden", !activeBucketFilter);

    document.getElementById("countGreen").textContent = counts.green;
    document.getElementById("countYellow").textContent = counts.yellow;
    document.getElementById("countRed").textContent = counts.red;
    document.getElementById("countUnseen").textContent = counts.unseen;

    ["green", "yellow", "red", "unseen"].forEach((b) => {
      const btnId = "boxBtn" + b.charAt(0).toUpperCase() + b.slice(1);
      const el = document.getElementById(btnId);
      if (el) el.classList.toggle("active-filter", activeBucketFilter === b);
    });
  }

  function showNextWord() {
    if (studyQueue.length === 0) {
      // Try rebuilding if in filtered mode and words remain in that bucket
      if (activeBucketFilter) {
        const remaining = wordBank[activeLevel].filter((w) => getWordBucket(w.id) === activeBucketFilter);
        if (remaining.length > 0) {
          studyQueue = shuffle(remaining).map((word) => ({ word, isRequeue: false }));
        }
      } else {
        buildStudyQueue();
      }
    }

    const quizCard = document.getElementById("quizCard");
    const emptyCard = document.getElementById("emptyStateCard");

    if (studyQueue.length === 0) {
      quizCard.classList.add("hidden");
      emptyCard.classList.remove("hidden");
      return;
    }

    quizCard.classList.remove("hidden");
    emptyCard.classList.add("hidden");

    currentItem = studyQueue.shift();
    hintCount = 0;
    isAnswered = false;

    const w = currentItem.word;
    const st = getWordStats(w.id);
    const total = st.correct + st.wrong + st.skipped;
    const bucket = getWordBucket(w.id);

    document.getElementById("wordPosBadge").textContent = w.pos;
    document.getElementById("requeueTag").classList.toggle("hidden", !currentItem.isRequeue);

    const historyEl = document.getElementById("wordHistoryBadge");
    if (total === 0) {
      historyEl.textContent = "⚪ Yeni Kelime";
    } else {
      const pct = Math.round((st.correct / total) * 100);
      const dot = bucket === "green" ? "🟢" : bucket === "yellow" ? "🟡" : "🔴";
      historyEl.textContent = `${dot} %${pct} (${st.correct}D / ${st.wrong}Y / ${st.skipped}B)`;
    }

    document.getElementById("turkishPrompt").textContent = w.tr;

    const hintEl = document.getElementById("letterHintDisplay");
    hintEl.classList.add("hidden");
    hintEl.textContent = "";

    document.getElementById("synonymBanner").classList.add("hidden");
    document.getElementById("feedbackPanel").classList.add("hidden");
    document.getElementById("quizSecondaryActions").classList.remove("hidden");

    const input = document.getElementById("englishInput");
    input.disabled = false;
    input.value = "";
    document.getElementById("checkBtn").disabled = false;
    setTimeout(() => input.focus(), 20);
  }

  function revealHint() {
    if (!currentItem || isAnswered) return;
    const target = currentItem.word.en;
    hintCount = Math.min(target.length, hintCount + 1);

    const chars = target.split("").map((ch, idx) => {
      if (ch === " " || ch === "-") return ch;
      return idx < hintCount ? ch : "_";
    });

    const hintEl = document.getElementById("letterHintDisplay");
    hintEl.textContent = `${chars.join(" ")}  (${target.length} harf)`;
    hintEl.classList.remove("hidden");
    document.getElementById("englishInput").focus();
  }

  function requeueWordSoon(word, minGap, maxGap) {
    // Remove duplicate already sitting in the immediate next few slots so we don't double-ask back-to-back
    studyQueue = studyQueue.filter((item) => item.word.id !== word.id);
    const offset = minGap + Math.floor(Math.random() * (maxGap - minGap + 1));
    const insertIdx = Math.min(offset, studyQueue.length);
    studyQueue.splice(insertIdx, 0, { word, isRequeue: true });
    return insertIdx;
  }

  function handleAnswerSubmit(mode) {
    // mode: "check" | "skip"
    if (!currentItem || isAnswered) return;

    const w = currentItem.word;
    const inputEl = document.getElementById("englishInput");
    const typed = normalizeEnglish(inputEl.value);

    if (mode === "check" && !typed) {
      inputEl.focus();
      return;
    }

    // Synonym safety check: don't penalize if user typed a valid English synonym from Oxford bank!
    if (mode === "check" && typed !== w.en && isValidSynonymForPrompt(typed, w)) {
      const synBanner = document.getElementById("synonymBanner");
      synBanner.textContent = `✨ "${typed}" de doğru bir karşılık! Bu karttaki hedef kelime "${w.en[0].toUpperCase()}" harfiyle başlıyor (${w.en.length} harf) — tekrar dene!`;
      synBanner.classList.remove("hidden");
      if (hintCount === 0) revealHint();
      inputEl.select();
      return;
    }

    document.getElementById("synonymBanner").classList.add("hidden");
    isAnswered = true;
    inputEl.disabled = true;
    document.getElementById("checkBtn").disabled = true;
    document.getElementById("quizSecondaryActions").classList.add("hidden");

    const st = getWordStats(w.id);
    const isCorrect = mode === "check" && typed === w.en;

    if (isCorrect) {
      st.correct += 1;
      st.lastResult = "correct";
      if (hintCount >= 2 && st.correct === 1 && st.wrong === 0 && st.skipped === 0) {
        st.usedHeavyHint = true;
      }
    } else if (mode === "skip") {
      st.skipped += 1;
      st.lastResult = "skipped";
    } else {
      st.wrong += 1;
      st.lastResult = "wrong";
    }
    st.updatedAt = Date.now();
    progress[w.id] = st;
    saveProgress();

    const newBucket = getWordBucket(w.id);
    const total = st.correct + st.wrong + st.skipped;
    const pct = Math.round((st.correct / total) * 100);

    let requeueNote = "";
    if (!isCorrect) {
      // Exact 4–5 words later re-queue requested by user!
      requeueWordSoon(w, 4, 5);
      requeueNote = "⏳ 4–5 kelime sonra tekrar karşına çıkacak.";
    } else if (newBucket === "yellow") {
      // Still in Yellow -> schedule one more reinforcement 7–8 words later so user can promote it to Green!
      requeueWordSoon(w, 7, 8);
      requeueNote = "🟡 Orta kutusuna yükseldi! Tam pekişmesi için biraz sonra bir kez daha sorulacak.";
    }

    const bucketLabel =
      newBucket === "green"
        ? "🟢 Biliyor kutusuna yerleşti"
        : newBucket === "yellow"
        ? "🟡 Orta kutusunda"
        : "🔴 Bilmiyor kutusuna eklendi";

    const feedbackPanel = document.getElementById("feedbackPanel");
    feedbackPanel.classList.remove("hidden", "is-correct", "is-wrong");
    feedbackPanel.classList.add(isCorrect ? "is-correct" : "is-wrong");

    document.getElementById("feedbackStatus").textContent = isCorrect
      ? "✅ Harika, Doğru!"
      : mode === "skip"
      ? "🏳️ Doğru Cevap:"
      : `❌ Yanlış (Yazdığın: "${inputEl.value.trim()}")`;

    document.getElementById("correctEnglishWord").textContent = w.en;
    document.getElementById("feedbackDetail").textContent = `${bucketLabel} (Başarı: %${pct}) ${
      requeueNote ? "• " + requeueNote : ""
    }`;

    updateStudyHeaderAndBoxes();
    speakEnglish(w.en);

    setTimeout(() => {
      document.getElementById("nextWordBtn").focus();
    }, 30);
  }

  // ==================== BOX INSPECTOR MODAL ====================
  function openBoxModal(bucket) {
    inspectedBucket = bucket;
    const titles = {
      green: "Biliyor (Yeşil Kutu)",
      yellow: "Orta (Sarı Kutu)",
      red: "Bilmiyor (Kırmızı Kutu)",
      unseen: "Yeni / Sorulmamış Kelimeler"
    };

    const dot = document.getElementById("boxModalDot");
    dot.className = `box-dot dot-${bucket}`;
    document.getElementById("boxModalTitle").textContent = `${activeLevel} — ${titles[bucket]}`;
    document.getElementById("boxSearchInput").value = "";

    const practiceBtn = document.getElementById("practiceThisBoxBtn");
    const wordsInBucket = wordBank[activeLevel].filter((w) => getWordBucket(w.id) === bucket);
    practiceBtn.disabled = wordsInBucket.length === 0;
    practiceBtn.style.opacity = wordsInBucket.length === 0 ? "0.45" : "1";

    renderBoxModalList("");
    document.getElementById("boxModal").classList.remove("hidden");
  }

  function renderBoxModalList(query) {
    const q = query.trim().toLowerCase();
    const listEl = document.getElementById("boxWordsList");
    const words = wordBank[activeLevel].filter((w) => {
      if (getWordBucket(w.id) !== inspectedBucket) return false;
      if (!q) return true;
      return w.en.includes(q) || w.tr.toLowerCase().includes(q);
    });

    document.getElementById("boxModalCount").textContent = words.length;

    if (words.length === 0) {
      listEl.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:32px 12px;">Bu kutuda gösterilecek kelime yok.</div>`;
      return;
    }

    listEl.innerHTML = "";
    // Show up to 250 items immediately for smooth DOM rendering
    words.slice(0, 250).forEach((w) => {
      const st = getWordStats(w.id);
      const total = st.correct + st.wrong + st.skipped;
      const pct = total ? Math.round((st.correct / total) * 100) : 0;

      const row = document.createElement("div");
      row.className = "word-row";
      row.innerHTML = `
        <div class="word-row-left">
          <div class="word-row-en">
            <span>${escapeHTML(w.en)}</span>
            <span class="pos-badge">${escapeHTML(w.pos)}</span>
          </div>
          <div class="word-row-tr">${escapeHTML(w.tr)}</div>
        </div>
        <div class="word-row-right">
          ${
            total > 0
              ? `<span class="ratio-pill ${inspectedBucket}">%${pct} (${st.correct}D/${st.wrong + st.skipped}Y)</span>`
              : `<span class="ratio-pill unseen">Sorulmadı</span>`
          }
          <button class="mini-action-btn speak-btn" type="button" title="Dinle">🔊</button>
          ${
            total > 0
              ? `<button class="mini-action-btn reset-word-btn" type="button" title="Kelime istatistiğini sıfırla">↺</button>`
              : ""
          }
        </div>
      `;

      row.querySelector(".speak-btn").addEventListener("click", () => speakEnglish(w.en));
      const resetBtn = row.querySelector(".reset-word-btn");
      if (resetBtn) {
        resetBtn.addEventListener("click", () => {
          delete progress[w.id];
          saveProgress();
          updateStudyHeaderAndBoxes();
          renderBoxModalList(document.getElementById("boxSearchInput").value);
        });
      }

      listEl.appendChild(row);
    });
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    // Navigation
    document.getElementById("brandHomeBtn").addEventListener("click", goHome);
    document.getElementById("backToHomeBtn").addEventListener("click", goHome);

    document.getElementById("resetFilterBtn").addEventListener("click", () => {
      openLevel(activeLevel, null);
    });
    document.getElementById("emptyReturnBtn").addEventListener("click", () => {
      openLevel(activeLevel, null);
    });

    // Sound toggle
    document.getElementById("soundToggleBtn").addEventListener("click", () => {
      settings.sound = !settings.sound;
      saveSettings();
      updateSoundUI();
    });

    // Quiz form
    document.getElementById("answerForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!isAnswered) {
        handleAnswerSubmit("check");
      } else {
        showNextWord();
      }
    });

    document.getElementById("hintBtn").addEventListener("click", revealHint);
    document.getElementById("dontKnowBtn").addEventListener("click", () => handleAnswerSubmit("skip"));
    document.getElementById("nextWordBtn").addEventListener("click", showNextWord);
    document.getElementById("speakAnswerBtn").addEventListener("click", () => {
      if (currentItem) speakEnglish(currentItem.word.en);
    });

    // Global Enter shortcut when feedback is visible
    document.addEventListener("keydown", (e) => {
      if (
        e.key === "Enter" &&
        isAnswered &&
        document.getElementById("studyView").classList.contains("active") &&
        document.getElementById("boxModal").classList.contains("hidden")
      ) {
        e.preventDefault();
        showNextWord();
      }
    });

    // Mastery box buttons
    ["boxBtnGreen", "boxBtnYellow", "boxBtnRed", "boxBtnUnseen"].forEach((id) => {
      const btn = document.getElementById(id);
      btn.addEventListener("click", () => openBoxModal(btn.dataset.bucket));
    });

    // Box modal events
    document.getElementById("closeBoxModalBtn").addEventListener("click", () => {
      document.getElementById("boxModal").classList.add("hidden");
    });
    document.getElementById("boxSearchInput").addEventListener("input", (e) => {
      renderBoxModalList(e.target.value);
    });
    document.getElementById("practiceThisBoxBtn").addEventListener("click", () => {
      document.getElementById("boxModal").classList.add("hidden");
      openLevel(activeLevel, inspectedBucket);
    });

    // Add word modal
    document.getElementById("addWordModalBtn").addEventListener("click", () => {
      document.getElementById("newWordLevel").value = activeLevel || "A1";
      document.getElementById("addWordMsg").classList.add("hidden");
      document.getElementById("addWordModal").classList.remove("hidden");
    });
    document.getElementById("closeAddWordModalBtn").addEventListener("click", () => {
      document.getElementById("addWordModal").classList.add("hidden");
    });
    document.getElementById("addWordForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const level = document.getElementById("newWordLevel").value;
      const en = normalizeEnglish(document.getElementById("newWordEn").value);
      const tr = document.getElementById("newWordTr").value.trim();
      const pos = document.getElementById("newWordPos").value.trim() || "kelime";
      if (!en || !tr) return;

      const cw = {
        id: `${level}:${en}:custom_${Date.now()}`,
        level,
        en,
        tr,
        pos
      };
      customWords.push(cw);
      saveCustomWords();
      buildWordBank();
      renderHome();
      if (document.getElementById("studyView").classList.contains("active")) {
        updateStudyHeaderAndBoxes();
      }

      document.getElementById("newWordEn").value = "";
      document.getElementById("newWordTr").value = "";
      const msg = document.getElementById("addWordMsg");
      msg.textContent = `✅ "${en}" kelimesi ${level} sınıfına eklendi!`;
      msg.classList.remove("hidden");
    });

    // Backup modal
    document.getElementById("backupModalBtn").addEventListener("click", () => {
      document.getElementById("backupMsg").classList.add("hidden");
      document.getElementById("backupModal").classList.remove("hidden");
    });
    document.getElementById("closeBackupModalBtn").addEventListener("click", () => {
      document.getElementById("backupModal").classList.add("hidden");
    });
    document.getElementById("exportBtn").addEventListener("click", () => {
      const payload = {
        exportedAt: new Date().toISOString(),
        progress,
        customWords
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `oxford-kelime-yedek-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
    document.getElementById("importFileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (parsed.progress && typeof parsed.progress === "object") {
            progress = Object.assign({}, progress, parsed.progress);
            saveProgress();
          }
          if (Array.isArray(parsed.customWords)) {
            customWords = parsed.customWords;
            saveCustomWords();
            buildWordBank();
          }
          renderHome();
          if (document.getElementById("studyView").classList.contains("active")) {
            buildStudyQueue();
            updateStudyHeaderAndBoxes();
            showNextWord();
          }
          const msg = document.getElementById("backupMsg");
          msg.textContent = "✅ Yedek başarıyla yüklendi!";
          msg.classList.remove("hidden");
        } catch (_) {
          alert("Geçersiz yedek dosyası.");
        }
      };
      reader.readAsText(file);
    });

    document.getElementById("resetAllBtn").addEventListener("click", () => {
      if (!confirm("Tüm çalışma istatistiklerini sıfırlamak istediğine emin misin?")) return;
      progress = {};
      saveProgress();
      renderHome();
      if (document.getElementById("studyView").classList.contains("active")) {
        buildStudyQueue();
        updateStudyHeaderAndBoxes();
        showNextWord();
      }
      document.getElementById("backupModal").classList.add("hidden");
    });

    // Close modals when clicking backdrop
    ["boxModal", "addWordModal", "backupModal"].forEach((id) => {
      const overlay = document.getElementById(id);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) overlay.classList.add("hidden");
      });
    });
  }

  function goHome() {
    document.getElementById("studyView").classList.remove("active");
    document.getElementById("homeView").classList.add("active");
    renderHome();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
