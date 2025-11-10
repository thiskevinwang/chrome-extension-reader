(() => {
  const WORD_CLASS = "main-content-reader-word";
  const ACTIVE_CLASS = "main-content-reader-word--active";
  const DEFAULT_WPM = 220;
  const CONTROL_ID = "main-content-reader-control";

  const INLINE_EXCLUDES = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEXTAREA",
    "INPUT",
    "BUTTON",
    "SELECT",
    "OPTION",
    "IFRAME",
    "SVG",
    "CANVAS",
    "AUDIO",
    "VIDEO",
  ]);

  // Common caption containers we avoid focusing.
  const CAPTION_CONTEXT_SELECTOR = [
    "figcaption",
    "[role='figcaption']",
    "[data-testid='image-caption']",
    "[data-testid='photo-caption']",
    "[data-component='imageCaption']",
    ".image-caption",
    ".photo-caption",
    ".media__caption",
    ".media-caption",
    ".gallery-caption",
    ".figure-caption",
    ".caption__text",
    ".caption-text",
  ].join(", ");

  const FIGURE_LIKE_SELECTOR =
    "figure, [role='figure'], .figure, .media, .gallery, .image, .photo";

  // Headings that tend to sit above the article and trigger errant scrolling.
  const HEADING_CONTEXT_SELECTOR = [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "[role='heading']",
    "[data-testid='headline']",
    "[data-component='headline']",
    "[data-qa='headline']",
    ".headline",
    ".article-headline",
    ".story-headline",
    ".article-title",
    ".story-title",
    ".section-heading",
    ".promo-headline",
  ].join(", ");

  const state = {
    words: [],
    index: -1,
    playing: false,
    wpm: DEFAULT_WPM,
    timerId: null,
    selecting: false,
    inlineRoot: null,
    inlineWordSpans: [],
    controlContainer: null,
    controlButton: null,
    selectButton: null,
    isInitialized: false,
    wordClickHandler: null,
    adSelectors: new Set([
      '[data-testid="Dropzone-1"]',
      "#story-ad-1-wrapper",
      '[id^="story-ad-"]',
      "[data-jc-version]",
      "[data-google-query-id]",
      ".ad.top-wrapper",
      "#top-wrapper",
      "#NYT_ABOVE_MAIN_CONTENT_REGION",
    ]),
    adObserver: null,
    lastContextWordIndex: null,
    lastContextSelectionText: "",
  };

  function normalizeSelector(rawSelector) {
    if (typeof rawSelector !== "string") {
      return null;
    }
    const trimmed = rawSelector.trim();
    if (!trimmed) {
      return null;
    }
    if (
      trimmed.startsWith("[") ||
      trimmed.startsWith(".") ||
      trimmed.startsWith("#")
    ) {
      return trimmed;
    }
    if (/^[\w-]+\s*=\s*("[^"]*"|'[^']*'|[^\s"']+)$/.test(trimmed)) {
      return `[${trimmed}]`;
    }
    return trimmed;
  }

  function teardownAdObserver() {
    if (!state.adObserver) {
      return;
    }
    state.adObserver.disconnect();
    state.adObserver = null;
  }

  function removeAdsNow() {
    if (!state.adSelectors.size) {
      return 0;
    }
    let removed = 0;
    state.adSelectors.forEach((selector) => {
      try {
        const matches = document.querySelectorAll(selector);
        matches.forEach((element) => {
          if (!element || !element.isConnected) {
            return;
          }
          if (
            element === document.documentElement ||
            element === document.body ||
            element === state.controlContainer ||
            (state.controlContainer &&
              element.contains(state.controlContainer)) ||
            element === state.controlButton ||
            element.contains(state.controlButton)
          ) {
            return;
          }
          element.remove();
          removed += 1;
        });
      } catch (err) {
        // Ignore invalid selectors during query execution.
      }
    });
    return removed;
  }

  function ensureAdObserver() {
    if (state.adObserver || !state.adSelectors.size) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (!state.adSelectors.size) {
        return;
      }
      removeAdsNow();
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
    state.adObserver = observer;
  }

  function setAdSelectors(selectors, options = {}) {
    const persist = options.persist !== false;
    const sourceArray = Array.isArray(selectors)
      ? selectors
      : typeof selectors === "string" && selectors.trim()
      ? [selectors]
      : [];
    const normalized = new Set();
    const invalidSelectors = [];
    sourceArray.forEach((raw) => {
      const candidate = normalizeSelector(raw);
      if (!candidate) {
        invalidSelectors.push(raw);
        return;
      }
      normalized.add(candidate);
    });

    state.adSelectors.clear();
    normalized.forEach((selector) => {
      state.adSelectors.add(selector);
    });

    if (state.adSelectors.size) {
      ensureAdObserver();
    } else {
      teardownAdObserver();
    }

    const removed = removeAdsNow();

    if (persist) {
      try {
        chrome.storage.sync.set({
          readerAdSelectors: Array.from(state.adSelectors),
        });
      } catch (err) {
        // Ignore storage failures in restricted contexts.
      }
    }

    return {
      selectors: Array.from(state.adSelectors),
      invalidSelectors,
      removed,
    };
  }
  /**
   *
   * @param {Element} container
   * @param {Element} target
   * @param {number} duration
   */
  function scrollToCenter(container, target, duration = 600) {
    const start = container.scrollTop;
    const targetOffset =
      target.offsetTop - container.clientHeight / 2 + target.clientHeight / 2;
    const diff = targetOffset - start;

    let startTime = null;

    function step(timestamp) {
      if (!startTime) startTime = timestamp;
      const t = Math.min(1, (timestamp - startTime) / duration);

      // ease-linear
      container.scrollTop = start + diff * t;

      if (t < 1) requestAnimationFrame(step);
    }

    requestAnimationFrame(step);
  }

  /**
   *
   * @param {Element} word
   * @returns
   */
  function bringWordIntoView(word) {
    if (!word) {
      return;
    }
    const scrollContainer =
      document.scrollingElement || document.documentElement || document.body;
    if (!scrollContainer) {
      return;
    }
    const wordRect = word.getBoundingClientRect();
    const currentTop = scrollContainer.scrollTop || 0;
    const viewportOffset = window.innerHeight * 0.25;
    const desiredTop = Math.max(wordRect.top + currentTop - viewportOffset, 0);
    try {
      scrollContainer.scrollTo({ top: desiredTop, behavior: "smooth" });
    } catch (err) {
      scrollContainer.scrollTop = desiredTop;
    }
  }

  function msPerWord() {
    return Math.max(60_000 / state.wpm, 40); // guard for extreme speeds
  }

  function delayForWord(index) {
    const base = msPerWord();
    if (!Number.isInteger(index) || index < 0) {
      return base;
    }
    const word = state.words[index];
    if (!word) {
      return base;
    }
    const text = (word.textContent || "").trim();
    if (!text) {
      return base;
    }

    // Longer pause for sentence endings.
    if (/[.!?]["'“”‘’)\]]*$/.test(text)) {
      // don't pause on a few common abbreviations
      if (
        /(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|a\.i|u\.s)\.$/i.test(text)
      ) {
        return base;
      }
      return base * 3;
    }

    // Slightly longer pause for commas and semicolons.
    if (/[,:;]["')\]]*$/.test(text)) {
      return base * 2;
    }

    return base;
  }

  function normalizeWordToken(text) {
    if (!text) {
      return "";
    }
    return text.replace(/[^a-z0-9]+/gi, "").toLowerCase();
  }

  function isCaptionContext(element) {
    if (!element || !element.isConnected) {
      return false;
    }
    if (element.closest(CAPTION_CONTEXT_SELECTOR)) {
      return true;
    }
    const figureAncestor = element.closest(FIGURE_LIKE_SELECTOR);
    if (!figureAncestor) {
      return false;
    }
    return Boolean(
      element.closest(
        "[class*='caption'], [data-component*='caption'], [data-testid*='caption'], [data-name*='caption']"
      )
    );
  }

  /**
   *
   * @param {Element} element
   * @returns
   */
  function isHeadingContext(element) {
    if (!element || !element.isConnected) {
      return false;
    }
    const heading = element.closest(HEADING_CONTEXT_SELECTOR);
    if (!heading) {
      return false;
    }
    const scrollTop =
      window.scrollY ??
      window.pageYOffset ??
      document.documentElement.scrollTop ??
      document.body.scrollTop ??
      0;
    const headingTop = heading.getBoundingClientRect().top + scrollTop;
    if (headingTop <= 240) {
      return true;
    }
    const isPrimaryHeading = heading.matches(
      "h1, [role='heading'][aria-level='1'], .headline, .article-headline, .story-headline, .article-title, .story-title"
    );
    if (isPrimaryHeading && headingTop <= 800) {
      return true;
    }
    return Boolean(
      heading.closest(
        "header, [role='banner'], .site-header, .global-header, .masthead, .promo, .hero, .top-story, .top-nav, .topnav, .navigation"
      )
    );
  }

  function resolveSkipReason(word) {
    if (!word) {
      return null;
    }
    if (isCaptionContext(word)) {
      return "caption";
    }
    if (isHeadingContext(word)) {
      return "heading";
    }
    return null;
  }

  function shouldSkipWord(word) {
    if (!word) {
      return false;
    }
    const cached = word.dataset.readerSkip;
    if (cached) {
      return cached !== "no";
    }
    const reason = resolveSkipReason(word);
    word.dataset.readerSkip = reason || "no";
    return Boolean(reason);
  }

  function findWordIndexByText(selectionText) {
    if (!selectionText || !state.words.length) {
      return -1;
    }
    const tokens = selectionText
      .trim()
      .split(/\s+/)
      .map((token) => normalizeWordToken(token))
      .filter(Boolean);
    if (!tokens.length) {
      return -1;
    }
    const limit = state.words.length - tokens.length;
    if (limit < 0) {
      return -1;
    }
    for (let i = 0; i <= limit; i += 1) {
      const first = normalizeWordToken(state.words[i]?.textContent || "");
      if (first !== tokens[0]) {
        continue;
      }
      let matched = true;
      for (let j = 1; j < tokens.length; j += 1) {
        const next = normalizeWordToken(state.words[i + j]?.textContent || "");
        if (next !== tokens[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return i;
      }
    }
    return -1;
  }

  function clearTimer() {
    if (state.timerId !== null) {
      window.clearTimeout(state.timerId);
      state.timerId = null;
    }
  }

  function findMainElement() {
    const explicitSelectors = [
      "article",
      "main",
      "[role='main']",
      "[itemprop='articleBody']",
      ".article-body",
      ".article__body",
      ".articleBody",
      ".content__body",
      ".main-content",
      ".post-content",
      ".entry-content",
      ".story-body",
      "#content",
      "#main",
      "#main-content",
    ];

    const candidateSet = new Set();

    explicitSelectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((element) => {
        if (element) {
          candidateSet.add(element);
        }
      });
    });

    if (!candidateSet.size) {
      const fallbackBlocks = document.body.querySelectorAll("section, div");
      let inspected = 0;
      fallbackBlocks.forEach((element) => {
        if (inspected > 120) {
          return;
        }
        inspected += 1;
        candidateSet.add(element);
      });
    }

    const negativeTags = new Set(["HEADER", "NAV", "ASIDE", "FOOTER"]);
    const negativeRoles = new Set([
      "navigation",
      "banner",
      "complementary",
      "contentinfo",
      "search",
    ]);
    const negativeClassHints = [
      "header",
      "nav",
      "footer",
      "sidebar",
      "menu",
      "advert",
      "ad-",
      "promo",
      "social",
      "subscribe",
      "breadcrumb",
    ];

    const minLength = 200;
    let bestElement = null;
    let bestScore = 0;

    candidateSet.forEach((element) => {
      if (!element || element === document.body || !element.isConnected) {
        return;
      }
      if (negativeTags.has(element.tagName)) {
        return;
      }
      const role = (element.getAttribute("role") || "").toLowerCase();
      if (role && negativeRoles.has(role)) {
        return;
      }
      const className =
        typeof element.className === "string"
          ? element.className.toLowerCase()
          : "";
      if (className) {
        for (const hint of negativeClassHints) {
          if (className.includes(hint)) {
            return;
          }
        }
      }
      const text = (element.innerText || "").trim();
      if (text.length < minLength) {
        return;
      }
      let score = text.length;
      const paragraphCount = element.querySelectorAll("p").length;
      if (paragraphCount) {
        score += Math.min(paragraphCount, 40) * 40;
      }
      const headingCount = element.querySelectorAll("h1, h2, h3").length;
      if (headingCount) {
        score += Math.min(headingCount, 12) * 60;
      }
      if (
        element.matches(
          "article, main, [role='main'], [itemprop='articleBody']"
        )
      ) {
        score *= 1.2;
      }
      const rect = element.getBoundingClientRect();
      if (rect.width < 280 || rect.height < 160) {
        score *= 0.6;
      }
      if (score > bestScore) {
        bestScore = score;
        bestElement = element;
      }
    });

    if (bestElement) {
      return bestElement;
    }
    return document.body;
  }

  function maybeHandleSpacebar(event) {
    if (event.defaultPrevented) {
      return;
    }
    if (event.code !== "Space") {
      return;
    }
    const activeElement = document.activeElement;
    if (
      activeElement &&
      ["INPUT", "TEXTAREA"].includes(activeElement.tagName)
    ) {
      return;
    }
    if (activeElement && activeElement.isContentEditable) {
      return;
    }
    event.preventDefault();
    togglePlay();
  }

  function prepareInlineWords(root, options = {}) {
    if (!root) {
      return;
    }
    if (state.inlineRoot && state.wordClickHandler) {
      state.inlineRoot.removeEventListener("click", state.wordClickHandler);
    }
    cleanupInlineWords();
    state.inlineRoot = root;
    state.inlineWordSpans = [];

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node || !node.nodeValue || !node.nodeValue.trim()) {
          return NodeFilter.FILTER_REJECT;
        }
        let parent = node.parentElement;
        while (parent) {
          if (INLINE_EXCLUDES.has(parent.tagName)) {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.id === CONTROL_ID) {
            return NodeFilter.FILTER_REJECT;
          }
          parent = parent.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      textNodes.push(current);
    }

    textNodes.forEach((node) => {
      const tokens = node.nodeValue.match(/\s+|\S+/g);
      if (!tokens || !tokens.length) {
        return;
      }
      const fragment = document.createDocumentFragment();
      tokens.forEach((token) => {
        if (/\s+/.test(token)) {
          fragment.appendChild(document.createTextNode(token));
          return;
        }
        const span = document.createElement("span");
        span.textContent = token;
        span.className = WORD_CLASS;
        fragment.appendChild(span);
        state.inlineWordSpans.push(span);
      });
      node.parentNode?.replaceChild(fragment, node);
    });

    state.words = state.inlineWordSpans;
    state.index = -1;
    if (state.inlineRoot) {
      if (!state.wordClickHandler) {
        state.wordClickHandler = (event) => {
          const target = event.target.closest(`.${WORD_CLASS}`);
          if (!target || !state.inlineRoot?.contains(target)) {
            return;
          }
          const nextIndex = state.words.indexOf(target);
          if (nextIndex === -1) {
            return;
          }
          clearTimer();
          setActiveIndex(nextIndex, { scroll: true });
          if (state.selecting) {
            exitSelecting({ notify: false });
            notifyPopup();
            play();
            return;
          }
          notifyPopup();
          if (state.playing) {
            state.timerId = window.setTimeout(step, delayForWord(state.index));
          }
        };
      }
      state.inlineRoot.addEventListener("click", state.wordClickHandler);
    }
    if (state.words.length > 0) {
      const initialIndex = resolvePlayableIndex(0, 1);
      if (
        Number.isInteger(initialIndex) &&
        initialIndex >= 0 &&
        initialIndex < state.words.length &&
        options.initialScroll !== false
      ) {
        bringWordIntoView(state.words[initialIndex]);
      }
      setActiveIndex(initialIndex, { scroll: false, allowSkip: false });
    }
  }

  function cleanupInlineWords() {
    if (state.inlineWordSpans.length) {
      state.inlineWordSpans.forEach((span) => {
        if (!span.parentNode) {
          return;
        }
        const textNode = document.createTextNode(span.textContent || "");
        span.replaceWith(textNode);
      });
      state.inlineRoot?.normalize();
    }
    if (state.inlineRoot && state.wordClickHandler) {
      state.inlineRoot.removeEventListener("click", state.wordClickHandler);
    }
    state.inlineRoot = null;
    state.inlineWordSpans = [];
    state.words = [];
    state.index = -1;
    state.lastContextWordIndex = null;
    state.lastContextSelectionText = "";
    exitSelecting({ notify: false });
    setControlVisibility(false);
  }

  function ensureControlButton() {
    if (state.controlContainer) {
      return;
    }
    const container = document.createElement("div");
    container.id = CONTROL_ID;
    container.className = "main-content-reader-controls";
    container.setAttribute("role", "group");

    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "main-content-reader-control";
    playButton.setAttribute("aria-label", "Toggle reader playback");
    playButton.addEventListener("click", () => {
      togglePlay();
    });

    const selectButton = document.createElement("button");
    selectButton.type = "button";
    selectButton.className = "main-content-reader-select";
    selectButton.setAttribute("aria-label", "Select a starting word");
    selectButton.textContent = "Select";
    selectButton.addEventListener("click", () => {
      toggleSelectingMode();
    });

    container.appendChild(playButton);
    container.appendChild(selectButton);
    document.documentElement.appendChild(container);

    state.controlContainer = container;
    state.controlButton = playButton;
    state.selectButton = selectButton;
    updateControlButton();
    updateSelectButton();
  }

  function setControlVisibility(visible) {
    if (!state.controlContainer) {
      return;
    }
    if (visible) {
      state.controlContainer.dataset.visible = "true";
    } else {
      delete state.controlContainer.dataset.visible;
    }
  }

  function updateControlButton() {
    if (!state.controlButton) {
      return;
    }
    state.controlButton.textContent = state.playing ? "Pause" : "Play";
    state.controlButton.setAttribute(
      "aria-pressed",
      state.playing ? "true" : "false"
    );
  }

  function updateSelectButton() {
    if (!state.selectButton) {
      return;
    }
    state.selectButton.textContent = state.selecting ? "Cancel" : "Select";
    state.selectButton.setAttribute(
      "aria-pressed",
      state.selecting ? "true" : "false"
    );
    if (state.selecting) {
      state.selectButton.dataset.active = "true";
    } else {
      delete state.selectButton.dataset.active;
    }
  }

  function exitSelecting(options = {}) {
    if (!state.selecting) {
      return;
    }
    state.selecting = false;
    updateSelectButton();
    if (options.notify !== false) {
      notifyPopup();
    }
  }

  function toggleSelectingMode() {
    if (!ensureWordsPrepared()) {
      return;
    }
    if (state.selecting) {
      exitSelecting();
      return;
    }
    pause();
    state.selecting = true;
    updateSelectButton();
    notifyPopup();
  }

  function handleContextMenu(event) {
    state.lastContextWordIndex = null;
    state.lastContextSelectionText = "";
    const prepared = ensureWordsPrepared({ initialScroll: false });
    if (!prepared) {
      return;
    }
    let range =
      document.caretRangeFromPoint?.(event.clientX, event.clientY) || null;
    if (!range && document.caretPositionFromPoint) {
      const position = document.caretPositionFromPoint(
        event.clientX,
        event.clientY
      );
      if (position) {
        try {
          const fallbackRange = document.createRange();
          fallbackRange.setStart(position.offsetNode, position.offset);
          fallbackRange.collapse(true);
          range = fallbackRange;
        } catch (err) {
          // Ignore range construction failures when the target is unavailable.
        }
      }
    }
    const selection = window.getSelection();
    let target = null;
    if (range) {
      let container = range.startContainer;
      if (container?.nodeType === Node.TEXT_NODE) {
        container = container.parentElement;
      }
      target = container?.closest?.(`.${WORD_CLASS}`) || null;
    }
    if (!target && selection && selection.rangeCount > 0) {
      let container = selection.getRangeAt(0).startContainer;
      if (container?.nodeType === Node.TEXT_NODE) {
        container = container.parentElement;
      }
      target = container?.closest?.(`.${WORD_CLASS}`) || null;
    }
    if (!target) {
      target = event.target?.closest?.(`.${WORD_CLASS}`) || null;
    }
    if (selection && selection.toString) {
      state.lastContextSelectionText = selection.toString().trim();
    }
    if (!state.lastContextSelectionText && target) {
      state.lastContextSelectionText = (target.textContent || "").trim();
    }
    if (!target) {
      return;
    }
    const index = state.words.indexOf(target);
    if (index !== -1) {
      state.lastContextWordIndex = index;
    }
  }

  function resolvePlayableIndex(startIndex, direction = 1) {
    // Walk forward or backward until we find a word we should present.
    if (!Number.isInteger(startIndex)) {
      return startIndex;
    }
    if (!state.words.length) {
      return startIndex;
    }
    const step = direction >= 0 ? 1 : -1;
    let index = startIndex;
    while (index >= 0 && index < state.words.length) {
      const candidate = state.words[index];
      if (!shouldSkipWord(candidate)) {
        return index;
      }
      index += step;
    }
    return index;
  }

  function setActiveIndex(nextIndex, options = {}) {
    if (!Number.isInteger(nextIndex)) {
      return;
    }
    const previousIndex = state.index;
    const previousWord = state.words[previousIndex];

    if (nextIndex < 0) {
      if (previousWord) {
        previousWord.classList.remove(ACTIVE_CLASS);
      }
      state.index = -1;
      return;
    }

    let targetIndex = nextIndex;
    if (options.allowSkip !== false) {
      const direction =
        options.direction ??
        (previousIndex === -1 || nextIndex >= previousIndex ? 1 : -1);
      targetIndex = resolvePlayableIndex(targetIndex, direction);
    }

    if (targetIndex < 0) {
      if (previousWord) {
        previousWord.classList.remove(ACTIVE_CLASS);
      }
      state.index = -1;
      return;
    }

    if (targetIndex >= state.words.length) {
      if (previousWord) {
        previousWord.classList.remove(ACTIVE_CLASS);
      }
      state.index = state.words.length;
      return;
    }

    const targetWord = state.words[targetIndex];
    if (!targetWord) {
      if (previousWord) {
        previousWord.classList.remove(ACTIVE_CLASS);
      }
      state.index = targetIndex;
      return;
    }

    if (options.allowSkip !== false && shouldSkipWord(targetWord)) {
      if (previousWord) {
        previousWord.classList.add(ACTIVE_CLASS);
      }
      state.index = previousIndex;
      return;
    }

    if (previousWord && previousWord !== targetWord) {
      previousWord.classList.remove(ACTIVE_CLASS);
    }

    state.index = targetIndex;
    targetWord.classList.add(ACTIVE_CLASS);
    if (options.scroll !== false) {
      bringWordIntoView(targetWord);
    }
  }

  function ensureWordsPrepared(options = {}) {
    if (state.words.length) {
      ensureControlButton();
      setControlVisibility(true);
      updateControlButton();
      return true;
    }
    const element = findMainElement();
    if (!element || !element.innerText.trim()) {
      setControlVisibility(false);
      return false;
    }
    prepareInlineWords(element, options);
    ensureControlButton();
    const hasWords = state.words.length > 0;
    setControlVisibility(hasWords);
    updateControlButton();
    return hasWords;
  }

  function updateActiveWord(nextIndex) {
    setActiveIndex(nextIndex);
  }

  function step() {
    clearTimer();
    if (!state.playing) {
      return;
    }
    const nextIndex = state.index + 1;
    if (nextIndex >= state.words.length) {
      stop();
      return;
    }
    updateActiveWord(nextIndex);
    state.timerId = window.setTimeout(step, delayForWord(state.index));
    notifyPopup();
  }

  function play() {
    exitSelecting({ notify: false });
    if (!ensureWordsPrepared()) {
      return;
    }
    if (state.playing) {
      return;
    }
    state.playing = true;
    updateControlButton();
    notifyPopup();
    clearTimer();
    state.timerId = window.setTimeout(step, delayForWord(state.index));
  }

  function pause() {
    if (!state.playing) {
      return;
    }
    state.playing = false;
    clearTimer();
    updateControlButton();
    notifyPopup();
  }

  function stop() {
    pause();
    if (state.words.length) {
      setActiveIndex(0, { scroll: false });
    }
    notifyPopup();
  }

  function togglePlay() {
    exitSelecting({ notify: false });
    if (state.playing) {
      pause();
    } else {
      play();
    }
  }

  function setWpm(newWpm) {
    if (!Number.isFinite(newWpm) || newWpm <= 0) {
      return;
    }
    state.wpm = Math.max(60, Math.min(newWpm, 1_200));
    try {
      chrome.storage.sync.set({ readerWpm: state.wpm });
    } catch (err) {
      // Ignore storage errors in restricted contexts.
    }
    if (state.playing) {
      clearTimer();
      state.timerId = window.setTimeout(step, delayForWord(state.index));
    }
    notifyPopup();
  }

  function notifyPopup() {
    try {
      chrome.runtime.sendMessage({
        type: "reader-status",
        payload: {
          playing: state.playing,
          wpm: state.wpm,
          totalWords: state.words.length,
          index: state.index,
          selecting: state.selecting,
        },
      });
    } catch (err) {
      // Ignore failures when no listeners are present.
    }
  }

  function handleMessage(message, sender, sendResponse) {
    if (!message || typeof message !== "object") {
      return;
    }
    switch (message.type) {
      case "reader-play":
        play();
        sendResponse?.({ ok: true });
        break;
      case "reader-pause":
        pause();
        sendResponse?.({ ok: true });
        break;
      case "reader-toggle":
        togglePlay();
        sendResponse?.({
          ok: true,
          playing: state.playing,
          totalWords: state.words.length,
          index: state.index,
          wpm: state.wpm,
          selecting: state.selecting,
        });
        break;
      case "reader-set-wpm":
        setWpm(Number(message.payload?.wpm));
        sendResponse?.({
          ok: true,
          wpm: state.wpm,
          selecting: state.selecting,
        });
        break;
      case "reader-sync":
        if (!state.words.length) {
          ensureWordsPrepared();
        }
        sendResponse?.({
          playing: state.playing,
          wpm: state.wpm,
          totalWords: state.words.length,
          index: state.index,
          selecting: state.selecting,
        });
        break;
      case "reader-set-ad-selectors": {
        const result = setAdSelectors(message.payload?.selectors);
        sendResponse?.({
          ok: true,
          selectors: result.selectors,
          invalidSelectors: result.invalidSelectors,
          removed: result.removed,
        });
        break;
      }
      case "reader-start-from-context": {
        const selectionText =
          typeof message.payload?.selectionText === "string"
            ? message.payload.selectionText
            : "";
        const prepared = ensureWordsPrepared({ initialScroll: false });
        if (!prepared) {
          sendResponse?.({ ok: false, reason: "no-content" });
          break;
        }
        let targetIndex = Number(message.payload?.index);
        if (!Number.isInteger(targetIndex) || targetIndex < 0) {
          if (
            Number.isInteger(state.lastContextWordIndex) &&
            state.lastContextWordIndex >= 0 &&
            state.lastContextWordIndex < state.words.length
          ) {
            targetIndex = state.lastContextWordIndex;
          } else {
            const candidates = [selectionText, state.lastContextSelectionText];
            for (let i = 0; i < candidates.length; i += 1) {
              const candidate = candidates[i];
              const idx = findWordIndexByText(candidate);
              if (idx !== -1) {
                targetIndex = idx;
                break;
              }
            }
          }
        }
        if (
          !Number.isInteger(targetIndex) ||
          targetIndex < 0 ||
          targetIndex >= state.words.length
        ) {
          sendResponse?.({ ok: false, reason: "no-word" });
          break;
        }
        const wasPlaying = state.playing;
        if (wasPlaying) {
          pause();
        }
        setActiveIndex(targetIndex, { scroll: true });
        state.lastContextWordIndex = null;
        state.lastContextSelectionText = "";
        play();
        sendResponse?.({
          ok: true,
          index: state.index,
          playing: state.playing,
        });
        break;
      }
      default:
        break;
    }
  }

  function init() {
    if (state.isInitialized) {
      return;
    }
    state.isInitialized = true;
    try {
      chrome.storage.sync.get(
        { readerWpm: DEFAULT_WPM, readerAdSelectors: null },
        (values) => {
          if (chrome.runtime.lastError) {
            ensureAdObserver();
            removeAdsNow();
            notifyPopup();
            return;
          }
          state.wpm = Number(values.readerWpm) || DEFAULT_WPM;
          if (Array.isArray(values.readerAdSelectors)) {
            setAdSelectors(values.readerAdSelectors, { persist: false });
          } else {
            ensureAdObserver();
            removeAdsNow();
          }
          notifyPopup();
        }
      );
    } catch (err) {
      ensureAdObserver();
      removeAdsNow();
      notifyPopup();
    }
    document.addEventListener("contextmenu", handleContextMenu, true);
    document.addEventListener("keydown", maybeHandleSpacebar, true);
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      handleMessage(message, sender, sendResponse);
      return true;
    });
  }

  init();
})();
