const screenAccessGranted = new URLSearchParams(window.location.search).get("screenAccess") === "granted";

const pages = [
  {
    label: "Welcome",
    title: "Welcome to BrainOS",
    description: "Set up your personal workspace. Review each checkpoint before starting BrainOS.",
    cards: [
      ["Find your work", "Search your indexed files, activity and conversations from one workspace."],
      ["Your choices", "Review tracking, permissions and the optional browser extension before continuing."],
    ],
  },
  {
    label: "What we track",
    title: "Review activity tracking",
    description: "BrainOS records activity locally when it starts. Review what may be collected on this computer.",
    cards: [
      ["Files and apps", "File changes in your home folder, subject to exclusions, plus app activity, window information and session times when available."],
      ["Terminal and browser", "Supported shells can record commands, working directories, timestamps and exit codes. The browser extension adds page titles and URLs, which can include private links."],
      ["Launch at login", "BrainOS starts when you sign in. Activity can be sensitive, so review the privacy guide before continuing."],
    ],
  },
  {
    label: "Permissions",
    title: "Review permissions",
    description: "macOS controls access to app and window information through Screen Recording permission.",
    cards: [
      [screenAccessGranted ? "Screen Recording · Allowed" : "Screen Recording · Not granted", screenAccessGranted
        ? "BrainOS can identify apps and window titles."
        : "After setup, you can open System Settings to allow access or continue without app and window tracking."],
      ["Other activity", "File and terminal activity can still be recorded if you continue without Screen Recording access."],
    ],
  },
  {
    label: "Browser extension",
    title: "Connect your browser",
    description: "The BrainOS extension is needed to include browser activity in your workspace. You can install it now or skip this step.",
    cards: [
      ["Why install it?", "The extension sends accessible page titles and URLs to BrainOS so browser activity can appear in your timeline and search context."],
      ["Optional for desktop use", "Without the extension, desktop file and app features remain available. You can download it later."],
    ],
    extension: true,
  },
  {
    label: "Ready to start",
    title: "Finish setup",
    description: "Confirm to start BrainOS and enable the local integrations described in the previous steps.",
    cards: [
      ["AI connections", "You can connect AI providers and choose models inside BrainOS, or skip provider setup."],
      ["Your data", "AI tasks can send relevant content to your selected provider when enabled. Review your provider and model choices in BrainOS."],
    ],
  },
];

let current = 0;
let openedExtension = false;
const heading = document.getElementById("heading");
const back = document.getElementById("back");
const next = document.getElementById("next");
const steps = document.getElementById("steps");
steps.replaceChildren(...pages.map((page, index) => {
  const item = document.createElement("li");
  const number = document.createElement("span");
  number.className = "number";
  number.textContent = String(index + 1);
  const label = document.createElement("span");
  label.textContent = page.label;
  item.append(number, label);
  return item;
}));

function render(focusHeading = false) {
  const page = pages[current];
  document.getElementById("step-label").textContent = `Step ${current + 1} of ${pages.length} · ${page.label}`;
  heading.textContent = page.title;
  document.getElementById("description").textContent = page.description;
  const details = document.getElementById("details");
  details.replaceChildren(...page.cards.map(([title, text]) => {
    const card = document.createElement("div");
    card.className = "card";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    card.append(strong, paragraph);
    return card;
  }));
  if (page.extension) {
    const download = document.createElement("button");
    download.className = "secondary download";
    download.textContent = "Download browser extension ↗";
    download.addEventListener("click", () => {
      window.setupWizard.openExtensionPage();
      openedExtension = true;
      next.textContent = "Continue";
      status.textContent = "The download page was requested. Return here when you are ready to continue.";
    });
    const status = document.createElement("p");
    status.className = "download-status";
    status.setAttribute("role", "status");
    if (openedExtension) status.textContent = "You can continue when you are ready.";
    details.append(download, status);
  }
  [...steps.children].forEach((step, index) => {
    if (index === current) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
    step.classList.toggle("done", index < current);
  });
  back.hidden = current === 0;
  next.textContent = page.extension && !openedExtension ? "Skip for now"
    : current === pages.length - 1 ? "Set up BrainOS" : "Continue";
  if (focusHeading) heading.focus();
}
document.getElementById("cancel").addEventListener("click", () => window.setupWizard.cancel());
back.addEventListener("click", () => { if (current > 0) { current--; render(true); } });
next.addEventListener("click", () => {
  if (current === pages.length - 1) window.setupWizard.finish();
  else { current++; render(true); }
});
render();
