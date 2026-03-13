let lastURL = location.href;
let captured = false;
let tokenCache = null;
let token = null;

function extractPageData() {
    return {
        title: document.title,
        url: location.href,
        headings: [...document.querySelectorAll("h1,h2,h3")].map(e => e.innerText),
        code: [...document.querySelectorAll("pre code")].map(e => e.innerText),
        text: document.body.innerText.slice(0, 50000)
    };
}

async function sendPageData() {

    if (captured) return;

    if (!token) return;

    captured = true;

    const pageData = extractPageData();

    try {

        await fetch("http://localhost:8000/api/v1/context/browser", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${token}`
            },
            body: JSON.stringify(pageData)
        });

    } catch (error) {
        console.log("Send error:", error.message);
    }
}

function startBrainOSCapture() {

    window.addEventListener("load", () => {
        setTimeout(sendPageData, 2000);
    });

    setInterval(() => {

        if (location.href !== lastURL) {

            lastURL = location.href;
            captured = false;

            setTimeout(sendPageData, 1500);

        }

    }, 2000);

    let mutationTimer = null;

    const observer = new MutationObserver(() => {

        if (mutationTimer) return;

        mutationTimer = setTimeout(() => {
            mutationTimer = null;

            if (!captured) sendPageData();

        }, 2000);

    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });
}

chrome.runtime.sendMessage({ type: "GET_TOKEN" }, (response) => {

    if (!response || !response.token) {
        console.log("Token not received");
        return;
    }

    token = response.token;

    // start capture AFTER token arrives
    startBrainOSCapture();

});