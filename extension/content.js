
const BRAINOS_BROWSER_EVENT_URL = "http://127.0.0.1:3456/api/browser/events";

let currentURL = location.href;
let startTime = Date.now();
let activeTime = 0;
let isActive = true;

let currentPageSelections = [];
let currentPageContent = scrapeContent();

// ─── Selection capturing ───────────────────────────────
function captureSelection() {
    const selection = window.getSelection();
    const selected = selection?.toString().trim();

    if (!selected || selected.length < 3) return;

    const alreadyCaptured = currentPageSelections.some(s => s.text === selected);
    if (alreadyCaptured) return;

    currentPageSelections.push({
        text: selected,
        timestamp: Date.now(),
    });
}

document.addEventListener("mouseup", captureSelection);
document.addEventListener("keyup", (e) => {
    if (e.shiftKey || e.key === "End" || e.key === "Home") {
        captureSelection();
    }
});


// ─── Tab Visibility Tracking ─────────────────────────────
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        activeTime += Date.now() - startTime;
        isActive = false;

        sendPageData(buildPageData(currentPageContent));
    } else {
        startTime = Date.now();
        isActive = true;
    }
});

// ─── Timing helpers ───────────────────────────────────────
function getActiveDuration() {
    return isActive ? activeTime + (Date.now() - startTime) : activeTime;
}

function resetTracking() {
    activeTime = 0;
    startTime = Date.now();
}

// ─── Content scraping ────────────────────
function scrapeContent() {
    const root =
        document.querySelector("article") ||
        document.querySelector("main") ||
        document.body;

    const text = Array.from(root.querySelectorAll("h1,h2,h3,p,li,pre,code"))
        .map(el => el.innerText?.trim())
        .filter(Boolean)
        .filter(t => t.length > 20)
        .join(" ")
        .slice(0, 1000);

    return {
        title: document.title,
        description: document.querySelector("meta[name='description']")?.content || "",
        url: location.href,
        text,
    };
}

// ─── Merge content + live duration at send time ───────────
function buildPageData(content) {
    return {
        ...content,
        selected: [...currentPageSelections],
        duration: Math.floor(getActiveDuration() / 1000),
    };
}

async function sendPageData(pageData) {
    console.log("BRAINOS Browser Event:", pageData);
    try {
        const res = await fetch(BRAINOS_BROWSER_EVENT_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(pageData),
        });
        if (!res.ok) console.log("Rejected:", res.status);
    } catch (e) {
        console.log("Send error:", e.message);
    }
}

function onNavigate(newURL, contentSnapshot) {
    if (newURL === currentURL) return;

    const content = contentSnapshot ?? currentPageContent;
    const dataToSend = buildPageData(content);
    sendPageData(dataToSend);

    currentURL = newURL;
    currentPageSelections = [];
    resetTracking();

    // Update cache for the new page
    setTimeout(() => {
        currentPageContent = scrapeContent();
    }, 300);
}

// ─── SPA Navigation Support ──────────────────────────────

const originalPushState = history.pushState;
history.pushState = function (...args) {
    const snapshot = scrapeContent();
    originalPushState.apply(this, args);
    onNavigate(location.href, snapshot);
};

const originalReplaceState = history.replaceState;
history.replaceState = function (...args) {
    const snapshot = scrapeContent();
    originalReplaceState.apply(this, args);
    onNavigate(location.href, snapshot);
};

window.addEventListener("load", () => {
    currentPageContent = scrapeContent();
    sendPageData(buildPageData(currentPageContent));
});

window.addEventListener("error", (e) => {
    console.error("BRAINOS script error:", e.message, e.lineno);
});

window.addEventListener("popstate", () => {
    onNavigate(location.href, null);
});

// ─── Page Close / Refresh ────────────────────────────────
window.addEventListener("beforeunload", () => {
    navigator.sendBeacon(
        BRAINOS_BROWSER_EVENT_URL,
        new Blob(
            [JSON.stringify(buildPageData(currentPageContent))],
            { type: "application/json" }
        )
    );
});

