import { ipcMain, shell } from "electron";
import { answerQuery, resetChatSession } from "../../lib/ai_pipeline/pipeline.js";

export function registerSemanticIPC() {
    ipcMain.handle("search:new-chat", () => {
        resetChatSession();
        return { success: true };
    });
    ipcMain.handle("backend:semantic-search", async (_, query) => {
        try {
            return await answerQuery(query);
        } catch (err) {
            return { success: false, error: err.message };
        }
    });

    // ── search:query ──────────────────────────────────────────────────────────
    // Used by the new query pipeline UI. Returns a standardised envelope so the
    // renderer never has to handle a thrown error.
    ipcMain.handle("search:query", async (_, { query, chatId, brief }) => {
        const buildEmptyPayload = (narrative) => ({
            success: false,
            answer: {
                response_type: "brief",
                paragraphs: [{ text: narrative, refs: [] }],
                references: {},
                confidence: "low",
                empty: true,
            },
            confidence: "low",
            intent: "topic_search",
            strategy: "semantic",
            time_range: null,
            plan_source: "fallback",
        });

        try {
            // answerQuery already returns a full PipelineResponse —
            // { success, answer: AnswerPayload, confidence, intent, strategy, time_range, plan_source }
            // Return it directly; do NOT nest it under another `answer` key.
            const response = await answerQuery(query, chatId, { brief });
            if (response.success) {
                return response;
            }
            return buildEmptyPayload(response.error || "Search failed.");
        } catch (err) {
            return buildEmptyPayload(err.message);
        }
    });


    // ── shell:openExternal ────────────────────────────────────────────────────
    ipcMain.handle("shell:openExternal", async (_, url) => {
        await shell.openExternal(url);
    });

}
