import path from "path";
import os from "os";
import fs from "fs";
import { BRAINOS_DIR, EVENTS_LOG } from "../paths.js";

export const MARKER = "BrainOS command capture";
export const END_MARKER = `# End ${MARKER}`;
export const HOOK_ENABLED_FILE = path.join(BRAINOS_DIR, ".terminal-hook-enabled");

function quoteShellPath(filePath) {
    return "'" + filePath.replaceAll("'", "'\\''") + "'";
}

function quotePowerShellPath(filePath) {
    return "'" + filePath.replaceAll("'", "''") + "'";
}

/**
 * On Windows, Documents can be redirected by OneDrive/Group Policy.
 * We read it from the registry via PowerShell to get the real path.
 * Falls back to the conventional location if the shell call fails.
 */
async function getWindowsDocumentsPath() {
    try {
        const { execSync } = await import("child_process");
        const result = execSync(
            `powershell -NoProfile -Command "[Environment]::GetFolderPath('MyDocuments')"`,
            { encoding: "utf8", timeout: 5000, windowsHide: true }
        ).trim();
        if (result && fs.existsSync(path.dirname(result))) return result;
    } catch {
        // fall through
    }
    return path.join(os.homedir(), "Documents");
}

export const ShellHooks = {
    bash: {
        legacyEnd: /^if \[\[ "\$PROMPT_COMMAND" != \*"__brainos_capture"\* \]\]; then\r?\n[^\r\n]*\r?\nfi\r?$/m.source,
        getProfiles: () => [
            path.join(os.homedir(), ".bashrc"),
            path.join(os.homedir(), ".bash_profile")
        ],
        snippet: () => `
# ${MARKER} — do not remove
__brainos_capture() {
    local __exit=$?
    [[ -f ${quoteShellPath(HOOK_ENABLED_FILE)} ]] || return "$__exit"
    local __cmd
    __cmd=$(HISTTIMEFORMAT='' builtin history 1 2>/dev/null | sed -E 's/^[[:space:]]*[0-9]+[[:space:]]*//')
    local __ts
    __ts=$(date +%s%3N 2>/dev/null || echo 0)
    printf '%s|%s|%s|%s\\n' "$__ts" "$__exit" "$PWD" "$__cmd" >> "${EVENTS_LOG}" 2>/dev/null
}
# Prepend so we run before any existing PROMPT_COMMAND entries
if [[ "$PROMPT_COMMAND" != *"__brainos_capture"* ]]; then
    PROMPT_COMMAND="__brainos_capture\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
fi
`
    },
    zsh: {
        legacyEnd: /^add-zsh-hook precmd __brainos_capture\r?$/m.source,
        getProfiles: () => [
            path.join(process.env.ZDOTDIR || os.homedir(), ".zshrc")
        ],
        snippet: () => `
# ${MARKER} — do not remove
__brainos_capture() {
    local __exit=$?
    [[ -f ${quoteShellPath(HOOK_ENABLED_FILE)} ]] || return "$__exit"
    local __cmd
    __cmd=$(fc -ln -1 2>/dev/null | sed -E 's/^[[:space:]]+//')
    local __ts
    __ts=$(date +%s%3N 2>/dev/null || echo 0)
    printf '%s|%s|%s|%s\\n' "$__ts" "$__exit" "$PWD" "$__cmd" >> "${EVENTS_LOG}" 2>/dev/null
}
autoload -Uz add-zsh-hook 2>/dev/null
add-zsh-hook precmd __brainos_capture
`
    },
    fish: {
        legacyEnd: /^end\r?$/m.source,
        getProfiles: () => [
            path.join(os.homedir(), ".config", "fish", "functions", "__brainos_capture.fish")
        ],
        snippet: () => `
# ${MARKER} — do not remove
function __brainos_capture --on-event fish_postexec
    set __exit $status
    test -f ${quoteShellPath(HOOK_ENABLED_FILE)}; or return
    set __ts (date +%s%3N 2>/dev/null; or echo 0)
    printf '%s|%s|%s|%s\\n' "$__ts" "$__exit" "$PWD" "$argv[1]" >> "${EVENTS_LOG}" 2>/dev/null
end
`
    },
    powershell: {
        legacyEnd: /^function prompt \{\r?\n[ \t]+__BrainOS-Capture\r?\n(?:(?!^# BrainOS command capture)[\s\S])*?^\}\r?$/m.source,
        getProfiles: async () => {
            const docsDir = await getWindowsDocumentsPath();
            return [
                path.join(docsDir, "PowerShell", "Microsoft.PowerShell_profile.ps1"),        // PS 7+
                path.join(docsDir, "WindowsPowerShell", "Microsoft.PowerShell_profile.ps1"), // PS 5
            ];
        },
        snippet: () => `
# ${MARKER} — do not remove
$script:__BrainOS_lastHistoryId = 0
$script:__BrainOS_pendingCommand = $null

function __BrainOS-RememberCommand {
    param([string]$line)
    if (-not [string]::IsNullOrWhiteSpace($line)) {
        $script:__BrainOS_pendingCommand = $line
    }
    return $true
}

function __BrainOS-Capture {
    $__ts  = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $__exit = if ($null -ne $global:LASTEXITCODE) { $global:LASTEXITCODE } elseif ($?) { 0 } else { 1 }
    if (!(Test-Path -LiteralPath ${quotePowerShellPath(HOOK_ENABLED_FILE)})) { return }
    $__cwd  = (Get-Location).ProviderPath

    $__cmd = $script:__BrainOS_pendingCommand
    if (-not $__cmd) {
        $__last = Get-History -Count 1 -ErrorAction SilentlyContinue
        if ($__last -and $__last.Id -ne $script:__BrainOS_lastHistoryId) {
            $script:__BrainOS_lastHistoryId = $__last.Id
            $__cmd = $__last.CommandLine
        }
    }

    if ($__cmd) {
        $script:__BrainOS_pendingCommand = $null
        $__cmd = $__cmd -replace '[|]', '\\|' -replace '[\\r\\n]+', ' '
        "$__ts|$__exit|$__cwd|$__cmd" | Add-Content -Path "${EVENTS_LOG}" -Encoding UTF8 -ErrorAction SilentlyContinue
    }
}

if (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue) {
    Set-PSReadLineOption -AddToHistoryHandler {
        param($line)
        __BrainOS-RememberCommand $line
    }
}

$script:__BrainOS_existingPrompt = $null
if (Test-Path Function:\\prompt) {
    $script:__BrainOS_existingPrompt = (Get-Item Function:\\prompt).ScriptBlock
}
function prompt {
    __BrainOS-Capture
    if ($script:__BrainOS_existingPrompt) {
        & $script:__BrainOS_existingPrompt
    } else {
        "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
    }
}
`
    }
};
