# Troubleshooting

[User guide](README.md) · [First launch](getting-started.md) · [Manage connections](providers.md)

## I skipped setup. How do I get back?

Open the main BrainOS window and select **AI providers** in the top right. You can manage connections there without repeating onboarding. If you only see a floating search box, press **Esc** and choose **Open Brain OS** from the tray menu.

## Provider setup

| What you see | What to try |
| --- | --- |
| **Secure storage is unavailable** | Unlock the system keyring or set up a secure keyring on Linux. Quit BrainOS from the tray and reopen it. You can skip setup while storage is unavailable. |
| **That connection name is already in use** | Choose a different label, such as **Work Groq**. Names must be unique across providers. Changing capitalization alone does not work. |
| **Enter a short connection name without credentials** | Enter a label between 1 and 60 characters on one line. Paste the key only in **API key**. |
| **The provider rejected this key** | Check that the selected provider issued the key. Copy it again without quotes, spaces or a `Bearer` prefix. Check the key’s permissions with the provider. |
| **API key needs attention** | An AI task tried to use a saved key and the provider rejected it. Open **AI providers**, find the connection named in the alert, and choose **Test** or **Replace key**. |
| **Provider credits needed** | The provider blocked an AI request because of insufficient credits or a spending limit. Check billing for the connection named in the alert. A key can pass **Test** while inference is still blocked by billing. |
| **Could not reach the provider** | Check your internet connection and whether the provider is reachable on your network. Retry once connectivity returns. |
| **Too many requests** | Pause before retrying. Avoid repeatedly selecting **Test**. |
| **Could not unlock this key** | Check the system keyring. If the key still cannot be unlocked, select **Replace key** and provide a valid key. |

### My key passed the test. Why is chat still failing?

**Test** checks the key. Check the selected **Chat model** above the question box and confirm your account has access to it. If a connection was removed, select **Default** or another eligible model. For other tasks, check both the model and its checkbox in **Task models**.

## I cannot find an imported file

1. Open **Files** and check the folder you selected. Images also have a separate **Images** view.
2. If the sidebar still shows **Scanning...**, wait for **Complete** and select **Done**.
3. Check that the original file still exists and opens outside BrainOS. Some folders and file types are skipped.
4. Try the [small plain text example](getting-started.md#import-a-folder). If that works, compare the original file’s type and folder permissions with the example.

## I can see a file but search misses its contents

A file can appear in **Files** before its contents are searchable. Try the exact filename first. If that works, open the original and check that it contains the words you searched for. For semantic search, enable **Shared embeddings** with an eligible provider before indexing. Check provider credits and model access if summaries or embeddings are missing.

Use **New Query** and the question box at the bottom of the page for these searches.

## Spotlight does not open

Choose **Toggle Spotlight** from the system tray. If that works, another app or an operating system shortcut may already use **Ctrl + Shift + Space**. If there is no tray icon, launch BrainOS and try again.

## BrainOS is still running after I close it

Choose **Quit Brain OS** from the tray menu to stop the desktop app. For startup behavior and terminal logging, see [How do I stop BrainOS?](privacy.md#how-do-i-stop-brainos).

## What should I include in a bug report?

Include the BrainOS release version, operating system, steps to reproduce the problem, expected result and exact error message. For connection problems, include the provider name. Remove keys, personal file paths, private messages and terminal commands from screenshots and logs.
