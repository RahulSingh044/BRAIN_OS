import { useCallback, useEffect, useState } from "react";
import { browser } from "wxt/browser";
import "./App.css";

const HEALTH_URL = "http://127.0.0.1:3456/health";
const PRIVACY_POLICY_VERSION = "1.0";

const CONSENT_KEY = "brainos-privacy-consent";

type ConsentRecord = {
  accepted: boolean;
  policyVersion: string;
  acceptedAt: string;
};

type Step = "loading" | "privacy" | "checking" | "result";

type ConnectionStatus = "connected" | "disconnected";

function App() {
  const [step, setStep] = useState<Step>("loading");
  const [accepted, setAccepted] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("disconnected");
  const [errorMessage, setErrorMessage] = useState("");

  const checkConnection = useCallback(async () => {
    setStep("checking");
    setErrorMessage("");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(HEALTH_URL, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Health check failed with status ${response.status}`);
      }

      setConnectionStatus("connected");
    } catch (error) {
      console.error("[BrainOS] Desktop health check failed:", error);

      setConnectionStatus("disconnected");

      setErrorMessage(
        error instanceof Error && error.name === "AbortError"
          ? "BrainOS did not respond. Make sure the desktop application is running."
          : "BrainOS desktop application was not detected. Please open BrainOS and try again.",
      );
    } finally {
      clearTimeout(timeout);
      setStep("result");
    }
  }, []);

  // Restore saved consent when the popup opens.
  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      try {
        const stored = await browser.storage.local.get(CONSENT_KEY);

        if (cancelled) return;

        const consent = stored[CONSENT_KEY] as ConsentRecord | undefined;

        if (
          consent?.accepted &&
          consent.policyVersion === PRIVACY_POLICY_VERSION
        ) {
          setAccepted(true);
          await checkConnection();
        } else {
          setStep("privacy");
        }
      } catch (error) {
        console.error("[BrainOS] Could not load privacy consent:", error);

        if (!cancelled) {
          setStep("privacy");
        }
      }
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [checkConnection]);

  const acceptPrivacyPolicy = async () => {
    if (!accepted) return;

    setErrorMessage("");

    const consent: ConsentRecord = {
      accepted: true,
      policyVersion: PRIVACY_POLICY_VERSION,
      acceptedAt: new Date().toISOString(),
    };

    try {
      await browser.storage.local.set({
        [CONSENT_KEY]: consent,
      });

      await checkConnection();
    } catch (error) {
      console.error("[BrainOS] Could not save privacy consent:", error);
      setErrorMessage("Could not save your consent. Please try again.");
    }
  };

  const resetSetup = async () => {
    await browser.storage.local.remove(CONSENT_KEY);

    setAccepted(false);
    setConnectionStatus("disconnected");
    setErrorMessage("");
    setStep("privacy");
  };

  return (
    <div className="popup">
      <header className="top">
        <div className="brand">
          <div className="brand-icon">
            <svg viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="8" />
              <path d="M12 8v4l2.5 2.5" />
            </svg>
          </div>

          <span>BrainOS</span>
        </div>

        {step === "result" && (
          <span
            className={`status-tag ${
              connectionStatus === "connected"
                ? "status-tag--success"
                : "status-tag--error"
            }`}
          >
            <span className="status-dot" />
            {connectionStatus === "connected" ? "Connected" : "Offline"}
          </span>
        )}
      </header>

      {step !== "loading" && (
        <div className="progress">
          <span
            className={
              step === "privacy" || step === "checking" || step === "result"
                ? "active"
                : ""
            }
          />
          <span
            className={step === "checking" || step === "result" ? "active" : ""}
          />
          <span className={step === "result" ? "active" : ""} />
        </div>
      )}

      {step === "loading" && (
        <main className="loading-state">
          <div className="spinner" />
          <p>Preparing your setup...</p>
        </main>
      )}

      {step === "privacy" && (
        <main className="content">
          <div className="eyebrow">STEP 01 OF 03</div>

          <h1>Your data. Your control.</h1>

          <p className="description">
            BrainOS uses your browser activity to build a searchable memory
            of your digital work. Review what the extension collects before
            enabling it.
          </p>

          <div className="policy-card">
            <h2>What BrainOS collects</h2>

            <div className="policy-item">
              <span className="policy-icon">↗</span>
              <div>
                <strong>Browsing activity</strong>
                <p>Page URLs, titles, navigation history and timestamps.</p>
              </div>
            </div>

            <div className="policy-item">
              <span className="policy-icon">▤</span>
              <div>
                <strong>Page context</strong>
                <p>Extracted text, headings, links and page metadata.</p>
              </div>
            </div>

            <div className="policy-item">
              <span className="policy-icon">⌁</span>
              <div>
                <strong>Interactions</strong>
                <p>Selected text, visibility, scrolling and engagement signals.</p>
              </div>
            </div>

            <div className="policy-item">
              <span className="policy-icon">⌂</span>
              <div>
                <strong>Local desktop processing</strong>
                <p>
                  Collected data is sent to the BrainOS desktop application
                  running on your device.
                </p>
              </div>
            </div>
          </div>

          <div className="privacy-note">
            <strong>Important</strong>
            <p>
              Do not enable this extension on sensitive pages unless you
              are comfortable with their content being collected. This
              consent screen does not itself guarantee encryption or
              exclude sensitive websites.
            </p>
          </div>

          <label className="agree">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>
              I have read and agree to the BrainOS Privacy Policy.
            </span>
          </label>

          {errorMessage && (
            <div className="inline-error" role="alert">
              {errorMessage}
            </div>
          )}

          <button
            className="cta"
            disabled={!accepted}
            onClick={acceptPrivacyPolicy}
          >
            Accept & continue
            <span>→</span>
          </button>

          <p className="footer-note">
            Privacy Policy · Version {PRIVACY_POLICY_VERSION}
          </p>
        </main>
      )}

      {step === "checking" && (
        <main className="checking-state">
          <div className="connection-animation">
            <div className="connection-ring" />
            <div className="connection-center">B</div>
          </div>

          <div>
            <div className="eyebrow">STEP 02 OF 03</div>
            <h1>Looking for BrainOS</h1>
            <p className="description">
              Checking whether the BrainOS desktop application is running
              on this device.
            </p>
          </div>

          <div className="endpoint">
            <span className="endpoint-dot" />
            <code>127.0.0.1:3456/health</code>
            <span className="endpoint-label">Checking</span>
          </div>
        </main>
      )}

      {step === "result" && (
        <main className="result-state">
          <div
            className={`result-icon ${
              connectionStatus === "connected"
                ? "result-icon--success"
                : "result-icon--error"
            }`}
          >
            {connectionStatus === "connected" ? "✓" : "!"}
          </div>

          <div className="eyebrow">STEP 03 OF 03</div>

          {connectionStatus === "connected" ? (
            <>
              <h1>BrainOS is connected.</h1>
              <p className="description">
                Your desktop application responded successfully. Your
                extension can now communicate with BrainOS.
              </p>

              <div className="connection-card">
                <span className="status-dot" />
                <div>
                  <strong>Desktop application</strong>
                  <p>Running and responding</p>
                </div>
                <span className="connected-label">Connected</span>
              </div>

              <p className="footer-note">
                Privacy consent saved on this browser.
              </p>
            </>
          ) : (
            <>
              <h1>BrainOS wasn't detected.</h1>
              <p className="description">
                Your privacy consent is saved, but the desktop application
                did not respond.
              </p>

              <div className="error-card" role="alert">
                {errorMessage}
              </div>

              <button className="cta" onClick={checkConnection}>
                Try again
                <span>↻</span>
              </button>

              <button className="secondary-btn" onClick={resetSetup}>
                Reset privacy consent
              </button>
            </>
          )}
        </main>
      )}
    </div>
  );
}

export default App;