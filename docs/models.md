# Choose models for AI tasks

[User guide](README.md) · [Manage connections](providers.md)

**Saving activates your Chat model.** Questions and matching context can go to your selected provider and incur charges. All other tasks start off. Assign a model and check the box under each task you want to enable. These tasks can incur charges even when Chat is unassigned.

## Where do I choose models?

After adding connections on first launch, select **Choose models**. Choose **Skip for now** to leave the settings unchanged.

You can return to **Task models** in the top right of the main window at any time.

## How do I change one task?

1. Find the task, such as **Chat** under **Chat & search**.
2. Use the first dropdown to choose a saved connection. Check the name if you have several keys for the same provider.
3. Use the second dropdown to choose an eligible model. Selecting another connection starts with its highest-priority eligible model.
4. To clear a choice, select **Unassigned** in the connection dropdown.
5. Check the box for each optional task you want. Read what it sends before enabling it. Selecting a recommended model alone leaves the switches unchanged.
6. Review the choices for all tasks, then select **Save and continue** on first launch or **Save changes** in settings. Leaving the page without saving discards edits.

## How are recommendations chosen?

BrainOS maintains an ordered list of provider and model pairs for each task. The first pair with a saved connection is recommended. If multiple keys match, the earliest connection wins. The list is curated and does not check account-specific model access.

Select the **Recommended** line beneath a task to reset just that choice. **Use recommended models** replaces all draft choices, including manual overrides. Save to keep the changes.

## Why is a model missing?

| Task | Eligible connections |
| --- | --- |
| Chat (search planning and answers) | Groq or OpenRouter |
| Working memory and memory classification | Groq or OpenRouter |
| File summaries | Groq or OpenRouter |
| Image understanding | Groq or OpenRouter vision models |
| Shared embeddings | OpenRouter embedding models |
| Timeline (activity and session summaries) | Groq or OpenRouter |

If a required connection is missing, add one in **AI providers**, then reopen **Task models**. Replacing a key keeps its assignments. Removing a connection clears its assignments without switching to another key.

## What does each task do?

**Chat** uses the same model to plan a search and answer from the results. The first planning request can suggest a chat title. In the message composer, choose a different model for one conversation. BrainOS remembers the override when you send a message. Select **Default** to follow the global setting again. With no Chat model, BrainOS uses rule-based planning and answers. Enabled memory and embedding tasks can still contact their providers.

**Working memory** tracks what you are doing in this conversation, such as "We are comparing two drafts and still need to choose a deadline."

**Memory classification** decides whether to keep a detail across conversations, keep it in this chat or ignore it. For example, "I prefer Python" could be a lasting preference, while "Use JavaScript for this demo" only applies here. You can choose different models for these two jobs.

**Image understanding** sends a resized image to a vision model for a description and transcription. Text is indexed locally. Check the original for numbers and names. Dedicated OCR and PDF processing are on hold.

**Timeline** uses one model for short activity summaries and the overall session. With automatic summaries off, BrainOS uses basic activity counts and app names.

**File summaries** sends the filename, language and selected passages to your model when a file is indexed. With this task off, BrainOS still indexes text and uses the filename as a label.

**Shared embeddings** uses OpenRouter to search by meaning. Enable it before scanning your files. Changing embedding models excludes incompatible vectors. There is no automatic rebuild. Without embeddings, you can still search by keyword and recall facts by matching words.
