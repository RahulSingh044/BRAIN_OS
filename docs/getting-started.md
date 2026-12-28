# Set up BrainOS and find your first file

[User guide](README.md) · [Troubleshooting](troubleshooting.md)

You can try BrainOS without a BrainOS account or an API key. For a first search, use a small folder containing a plain text file you are comfortable sending for processing.

**Before opening BrainOS**, read [What BrainOS records and sends](privacy.md). Background activity tracking can begin when the app starts, before you select a folder. Skipping key setup does not enable offline mode.

## Install and open the app

Use the desktop release file for your operating system.

- **Windows** — Run the BrainOS installer and follow the prompts. Open **BrainOS** from the Start menu.
- **Linux** — Save the BrainOS AppImage somewhere you plan to keep it. In your file manager, open its properties, allow execution under permissions, then open the AppImage.

If BrainOS is already running in the background, open its system tray menu and choose **Open Brain OS**.

## Choose how to start

On the **Connect your AI providers** screen, choose one of these paths.

- **Try the app first.** Select **Skip for now**. You can add connections later from **AI providers** in the main window.
- **Save a connection.** Choose **Groq** or **OpenRouter**, then follow the [provider setup guide](providers.md). After saving, add another connection or select **Choose models**. Review the [task recommendations](models.md) and select **Save and continue** or **Skip for now**.

BrainOS remembers **Save and continue** or **Skip for now** on this device. If you already see **Brain OS Search**, you can start there.

## Import a folder

1. Create a small folder called `BrainOS Demo`. Inside it, save a plain text file called `garden-plan.txt` containing “Plant basil and mint on the balcony in April.”
2. In BrainOS, select **Import Data** at the bottom of the left sidebar. If the sidebar is collapsed, look for the download icon.
3. In **Allow Desktop Access**, select **Allow Access** to open the folder picker.
4. Choose the **BrainOS Demo** folder. BrainOS scans supported files in the folder and its subfolders.
5. Follow the progress in the sidebar. When you see **Complete**, select **Done**.
6. Open **Files** and look for `garden-plan.txt`. Select it and choose **Open in Default App** to check the original.

You can select **Cancel** during a scan. Files already processed may remain in the index.

## Try your first question

1. Select **New Query** in the sidebar.
2. In the question box at the bottom of the page, type “Find garden-plan.txt” and press **Enter**.
3. Try “Which herbs did I plan to grow on the balcony?” Compare the answer with the original file. It should mention basil and mint if content search and AI processing succeeded.

Finding the file by name and answering a question about its contents are separate checks. If only the first works, see [I can see a file but search misses its contents](troubleshooting.md#i-can-see-a-file-but-search-misses-its-contents).

Next, learn how to [reopen chats, review activity and use Spotlight](everyday-use.md).
