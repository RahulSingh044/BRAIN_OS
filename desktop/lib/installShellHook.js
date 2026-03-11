import fs from "fs";
import os from "os";
import path from "path";

export function installHook() {

    const home = os.homedir();

    if (process.platform === "win32") {

        const profileDirs = [
            path.join(home, "Documents", "PowerShell"),
            path.join(home, "Documents", "WindowsPowerShell"),
        ];

        const hook = `

            # BrainOS command capture — do not remove
            function brainos_capture {
                $lastCmd = (Get-History -Count 1 -ErrorAction SilentlyContinue)
                if ($lastCmd) {
                    $cmd = $lastCmd.CommandLine
                    $cwd = (Get-Location).Path
                    $exitCode = $lastCmd.ExecutionStatus
                    try {
                        & "$HOME\\.brainos\\logger.exe" "$cmd" "$exitCode" "$cwd"
                    } catch { }
                }
            }

            # Override prompt to capture commands
            $_brainos_original_prompt = if (Test-Path Function:\\prompt) { Get-Content Function:\\prompt } else { $null }
            function prompt {
                brainos_capture
                "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
            }
            `;

        for (const dir of profileDirs) {
            const profile = path.join(dir, "Microsoft.PowerShell_profile.ps1");

            if (!fs.existsSync(profile)) {
                fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(profile, hook, "utf8");
                console.log(`[BrainOS] Created PowerShell profile at ${profile}`);
                continue;
            }

            const content = fs.readFileSync(profile, "utf8");

            if (!content.includes("BrainOS command capture")) {
                fs.appendFileSync(profile, hook, "utf8");
                console.log(`[BrainOS] Hook appended to ${profile}`);
            } else {
                console.log(`[BrainOS] Hook already installed in ${profile}`);
            }
        }

    } else if (process.platform === "darwin") {

        // macOS uses zsh as default shell since Catalina
        const zshrc = path.join(home, ".zshrc");

        const hook = `

# BrainOS command capture — do not remove
brainos_capture() {
    setopt LOCAL_OPTIONS NO_MONITOR
    local LAST_CMD=$(fc -ln -1 | sed -E 's/^[[:space:]]+//')
    local EXIT_CODE=$?
    ~/.brainos/logger "$LAST_CMD" "$EXIT_CODE" "$(pwd)" &>/dev/null &
    disown
}

autoload -Uz add-zsh-hook
add-zsh-hook precmd brainos_capture
`;

        if (!fs.existsSync(zshrc)) {
            fs.writeFileSync(zshrc, hook, "utf8");
            console.log("[BrainOS] Created .zshrc with hook");
            return;
        }

        const content = fs.readFileSync(zshrc, "utf8");

        if (!content.includes("BrainOS command capture")) {
            fs.appendFileSync(zshrc, hook, "utf8");
            console.log("[BrainOS] Hook appended to .zshrc");
        } else {
            console.log("[BrainOS] Hook already installed in .zshrc");
        }

    } else {

        // Linux — bash is the default shell
        const bashrc = path.join(home, ".bashrc");

        const hook = `

# BrainOS command capture — do not remove
brainos_capture() {
    local LAST_CMD=$(history 1 | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]+//')
    local EXIT_CODE=$?
    ~/.brainos/logger "$LAST_CMD" "$EXIT_CODE" "$(pwd)" &
}

PROMPT_COMMAND="brainos_capture;\${PROMPT_COMMAND}"
`;

        if (!fs.existsSync(bashrc)) {
            fs.writeFileSync(bashrc, hook, "utf8");
            console.log("[BrainOS] Created .bashrc with hook");
            return;
        }

        const content = fs.readFileSync(bashrc, "utf8");

        if (!content.includes("BrainOS command capture")) {
            fs.appendFileSync(bashrc, hook, "utf8");
            console.log("[BrainOS] Hook appended to .bashrc");
        } else {
            console.log("[BrainOS] Hook already installed in .bashrc");
        }

    }
}