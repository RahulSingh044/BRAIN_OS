# Connect Groq and OpenRouter

[User guide](README.md) · [Troubleshooting](troubleshooting.md)

You can save several connections for either provider. Each connection pairs a name you choose with one API key. For example, you can save **Groq Personal**, **Groq Work** and **OpenRouter Personal** on the same device.

**What does verification do?** BrainOS sends a check directly to the selected provider. It does not send a chat prompt or file during this check. A successful check confirms that the provider accepted that request. It does not confirm access to every model. Choose a model in **Task models** or the chat composer to use the key.

## Where do I get an API key?

| Provider | Open the provider’s dashboard | What to do there |
| --- | --- | --- |
| Groq | [GroqCloud API Keys](https://console.groq.com/keys) | Sign in, select the intended project, choose **Create API Key** and copy the generated key. |
| OpenRouter | [OpenRouter Keys](https://openrouter.ai/settings/keys) | Sign in, create a key for BrainOS and copy the generated key. |

You can also open the dashboard using the key link at the top of the connection form. If you use a work account, check that you have permission to create and use a key.

## How do I add a connection?

1. On first launch, start at **Connect your AI providers**. Later, open **AI providers** in the top right of the main window.
2. Select **Add connection** on the **Groq** or **OpenRouter** card.
3. Enter a unique **Connection name** of up to 60 characters. This label is visible in the app. Keep the key out of it.
4. Paste the key into **API key**. Paste only the key, without quotes or the word `Bearer`.
5. Select **Verify and save**. Wait for **Key verified and saved.** Check that the name appears under **Saved connections**.
6. Repeat for any additional keys. Select **Choose models** during onboarding or **Task models** in settings to [review model choices](models.md).

If verification fails, [check the error message](troubleshooting.md#provider-setup). You can cancel the form and try again later.

## How do I check or replace a key?

Open **AI providers → Saved connections** and find the correct connection by name.

- **Test** checks the saved key directly with the provider. A successful check shows the connection name followed by “verified.”
- **Replace key** opens the form for that connection. Paste the new key and select **Verify and save**. If verification fails, the previous saved key stays in place.

To switch from Groq to OpenRouter or vice versa, add a separate connection for the other provider.

## How do I remove or revoke a key?

1. Under **Saved connections**, choose **Remove** beside the connection.
2. Check the name, then select **Confirm removal**. The entry disappears from this device and its task assignments are cleared. Other connections are unchanged.
3. To disable the key everywhere, revoke it in the provider’s dashboard linked above. Other apps using that key will also lose access.

If a key was exposed, revoke it with the provider immediately. Create a new key and use **Replace key** in BrainOS. Never include keys in screenshots or support requests.
