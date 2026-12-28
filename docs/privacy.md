# What BrainOS records and sends

[User guide](README.md) · [Provider keys](providers.md)

**Read this before using BrainOS on a shared or work computer.** BrainOS can start monitoring activity when it launches, even if you skip provider setup or never use **Import Data**. If you cannot share work content with external services, check with your administrator before running the app.

## What happens on my computer?

| Feature | What BrainOS can record |
| --- | --- |
| Files | File changes under your home folder, subject to exclusions. Importing a folder also scans supported files in its subfolders. |
| Apps and timeline | Application activity, window information and session times. |
| Terminal | Commands, working directories, timestamps and exit codes from supported shells. |
| Browser | With the BrainOS extension active, page titles and URLs from pages the extension can access. URLs can include search terms or private links. |
| Chats | Messages, conversation titles and memories used to answer later questions. |

BrainOS keeps local databases for chat history, memories, indexed files and activity. Anyone with access to your unlocked desktop may be able to open BrainOS and read your history. There is no separate BrainOS sign-in screen.

## What can leave my device?

- **Questions and chat memory.** BrainOS can send your question, recent messages, relevant memories and matching activity or file details to the backend.
- **Indexing.** BrainOS can send file text, excerpts and images for summaries, text extraction and search. This can happen before you ask a question.
- **Timeline.** BrainOS can send activity events, file and folder names, app names and timestamps to generate session summaries.
- **Key verification.** BrainOS sends the key directly to Groq or OpenRouter when you save or test that connection. It stores saved keys encrypted on the device. Connection names are visible, so keep secrets out of them.

The backend can use external AI and text recognition services. **Skip for now** skips provider setup only. Removing saved connections does not turn off backend processing or delete chats, indexed data or activity records.

## What changes in my terminal?

BrainOS can add command logging to PowerShell, Bash, Zsh or Fish startup files. The added code is marked `BrainOS command capture`. On Windows, setup can also change the current user's PowerShell execution policy to `RemoteSigned` if it is `Undefined` or `Restricted`.

Avoid typing keys, passwords or tokens directly in terminal commands. A command can appear in the log even when its output contains no sensitive information.

## How do I stop BrainOS?

1. Open the BrainOS icon in the system tray. Check hidden icons if needed.
2. Select **Quit Brain OS**. Closing the main window only hides it.
3. The installed app can register itself to start when you sign in. Check your operating system’s startup applications if it reappears after sign-in.

**Quitting the desktop app does not remove terminal logging.** Installed shell hooks can continue writing a local log independently. If you need to stop command capture, quit BrainOS and have the marked BrainOS hook removed from each affected shell profile. Close and reopen those terminals. Starting BrainOS again can reinstall the hooks. On a managed computer, ask your administrator to review the changes before starting the app again.
