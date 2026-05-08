document.addEventListener("DOMContentLoaded", async () => {
    const status = document.getElementById("status");
    const uplink = document.getElementById("uplink-status");
    const progress = document.getElementById("progress");

    // Initial state
    status.innerText = "CONNECTING_TO_AGENT...";

    try {
        const res = await fetch("http://127.0.0.1:3456/health");
        const data = await res.json();
        console.log("data from the extension", data);

        if (res.ok && data.ok) {
            // Success Logic
            status.innerText = "AGENT_ONLINE";
            status.style.color = "var(--green)";

            uplink.innerText = "SYNCHRONIZED";
            uplink.style.color = "var(--green)";

            progress.style.animation = "none";
            progress.style.width = "100%";
            progress.style.background = "var(--green)";

            setTimeout(() => {
                window.close();
            }, 3000);
        } else {
            handleError("AGENT_REJECTED");
        }

    } catch (err) {
        handleError("AGENT_OFFLINE");
    }

    function handleError(msg) {
        status.innerText = msg;
        status.style.color = "var(--red)";

        uplink.innerText = "ERROR";
        uplink.style.color = "var(--red)";

        progress.style.animation = "none";
        progress.style.width = "0%";
    }
});
