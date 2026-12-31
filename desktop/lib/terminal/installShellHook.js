import fs from "fs";
import path from "path";
import { ShellHooks, MARKER, END_MARKER, HOOK_ENABLED_FILE } from "./shellHooks.js";
import { EVENTS_LOG, ensureBrainOsDir } from "../paths.js";

const hookStart = `^# ${MARKER}[^\\r\\n]*\\r?\\n`;

function removeHookBlock(content, hook, filePath) {
    const body = `(?:(?!^# ${MARKER})[\\s\\S])*?`;
    const bounded = new RegExp(`${hookStart}${body}^${END_MARKER}\\r?$(?:\\n|$)`, "gm");
    const legacy = new RegExp(`${hookStart}${body}${hook.legacyEnd}(?:\\n|$)`, "gm");
    const clean = content.replace(bounded, "").replace(legacy, "");
    if (new RegExp(hookStart, "m").test(clean)) {
        throw new Error(`Unrecognized BrainOS terminal hook in ${filePath}`);
    }
    return clean;
}

function platformHooks() {
    return process.platform === "win32"
        ? [ShellHooks.powershell]
        : [ShellHooks.bash, ShellHooks.zsh, ShellHooks.fish];
}

export async function uninstallHooks() {
    fs.rmSync(HOOK_ENABLED_FILE, { force: true });
    const errors = [];
    for (const hook of platformHooks()) {
        for (const profile of await hook.getProfiles()) {
            if (!fs.existsSync(profile)) continue;
            try {
                const content = fs.readFileSync(profile, "utf8");
                const clean = removeHookBlock(content, hook, profile);
                if (clean === content) continue;
                if (hook === ShellHooks.fish && !clean.trim()) fs.unlinkSync(profile);
                else fs.writeFileSync(profile, clean, "utf8");
            } catch (error) {
                errors.push(error.message);
            }
        }
    }
    if (errors.length) throw new Error(errors.join("\n"));
}

export async function installHook() {
    ensureBrainOsDir();
    try {
        if (!fs.existsSync(EVENTS_LOG)) {
            fs.mkdirSync(path.dirname(EVENTS_LOG), { recursive: true });
            fs.writeFileSync(EVENTS_LOG, "", "utf8");
        }
    } catch (err) {
        // events.log may be momentarily locked by a PowerShell Add-Content call.
        // This is non-fatal — the watcher will recreate the file on first use.
        console.warn("[BrainOS] Could not initialize events.log (may be locked):", err.message);
    }

    const { platform } = process;
    fs.writeFileSync(HOOK_ENABLED_FILE, "", { flag: "a" });
    for (const hook of platformHooks()) {
        const snippet = hook.snippet() + END_MARKER + "\n";
        for (const profile of await hook.getProfiles()) {
            const content = fs.existsSync(profile) ? fs.readFileSync(profile, "utf8") : "";
            if (content.includes(snippet)) continue;

            let clean;
            try {
                clean = removeHookBlock(content, hook, profile);
            } catch (error) {
                console.warn("[BrainOS]", error.message);
                continue;
            }
            fs.mkdirSync(path.dirname(profile), { recursive: true });
            fs.writeFileSync(profile, clean + snippet, "utf8");
        }
    }

    if (platform === "win32") {
        try {
            const { execFileSync } = await import("child_process");
            execFileSync(
                "powershell", ["-NoProfile", "-NonInteractive", "-Command", `
                    $previous = Get-ExecutionPolicy -Scope CurrentUser
                    if ($previous -in @('Undefined', 'Restricted')) {
                        $state = $env:BRAINOS_POLICY_STATE
                        if (!(Test-Path -LiteralPath $state)) {
                            [IO.File]::WriteAllText($state, [string]$previous)
                        }
                        Set-ExecutionPolicy -Scope CurrentUser RemoteSigned -Force -ErrorAction Stop
                    }
                `],
                {
                    env: { ...process.env, BRAINOS_POLICY_STATE: path.join(path.dirname(HOOK_ENABLED_FILE), ".terminal-policy-before") },
                    timeout: 8000,
                    windowsHide: true,
                },
            );
        } catch {
            // Execution policy setting failed
        }
    }
}
