# Choose models for AI tasks

[User guide](README.md) · [Manage connections](providers.md)

**This version saves preferences only.** The BrainOS backend still handles AI requests. Saving choices does not send prompts, rebuild the search index or switch billing to your key.

## Where do I choose models?

After adding connections on first launch, select **Choose models**. If you already saved connections in an earlier version, you may see this review once when you next open BrainOS. Choose **Skip for now** to leave the settings unchanged.

You can return to **Task models** in the top right of the main window at any time.

## How do I change one task?

1. Find the task, such as **Answer generation** under **Chat & search**.
2. Use the first dropdown to choose a saved connection. Check the name if you have several keys for the same provider.
3. Use the second dropdown to choose an eligible model. Selecting another connection starts with its highest-priority eligible model.
4. To clear a choice, select **Unassigned** in the connection dropdown.
5. Review the choices for all tasks, then select **Save and continue** on first launch or **Save changes** in settings. Leaving the page without saving discards edits.

## How are recommendations chosen?

BrainOS maintains an ordered list of provider and model pairs for each task. The first pair with a saved connection is recommended. If multiple keys match, the earliest connection wins. The list is curated and does not check account-specific model access.

Select the **Recommended** line beneath a task to reset just that choice. **Use recommended models** replaces all draft choices, including manual overrides. Save to keep the changes.

## Why is a model missing?

| Task | Eligible connections |
| --- | --- |
| Query planning, answer generation and chat titles | Groq or OpenRouter |
| Working memory and memory classification | Groq or OpenRouter |
| File summaries and image text interpretation | Groq or OpenRouter |
| Image understanding | OpenRouter vision models |
| Shared embeddings | OpenRouter embedding models |
| Activity and session summaries | Groq or OpenRouter |

If a required connection is missing, add one in **AI providers**, then reopen **Task models**. Replacing a key keeps its assignments. Removing a connection clears its assignments without switching to another key.

**Image understanding** reads images directly. **Image text interpretation** summarizes text extracted by a separate OCR service. OCR itself has no model dropdown.

**Shared embeddings** keeps files, memories and queries searchable using the same model. Existing vectors would need to be rebuilt before a different embedding model could be used.
