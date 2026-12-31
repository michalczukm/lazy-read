# Save to lazy-read on iPhone

Each reader generates a separate save-only key. Sign in to Cloud and check the email in Settings first. Replace any key issued before the account upgrade. This Shortcut always saves to Cloud. For Local, copy the link, paste it into **Article URL** in the installed reader and tap **Save**.

You need your library’s HTTPS address and an internet connection. Set this up once in Apple Shortcuts. The action appears in the Share sheet and leaves you in the app you shared from.

## Build the Shortcut

1. In **Shortcuts**, tap **+** and name it **Save to lazy-read**. In Details enable **Show in Share Sheet**. Tap the input types at the top and select **URLs** and **Text**. Choose **Stop and Respond** for no input.
2. Add **Get URLs from Input** using **Shortcut Input**. Add **Count** set to **Items** in the resulting URLs. Add **If** the count **is not** 1, **Show Alert** with “Share one public HTTPS article link.” and **Stop This Shortcut**. End the If.
3. Add **Get Item from List** set to **First Item** of the URLs from step 2. Use **Set Variable** to name that result **Article URL**. This sends only the link, even when the shared text includes a title.
4. Add a **Text** action for your private key. In lazy-read open **Settings → iPhone Shortcut → Create key** and tap **Copy key**. Paste it into that Text field. It appears only once in lazy-read. Never enter your browser password. Anyone who can edit the Shortcut can see this field. Keep the populated Shortcut private and remove the key before exporting any copy.
5. Add **Get Contents of URL**. Replace the suggested input with your fixed HTTPS address from **Settings → Set up Save to lazy-read**, for example `https://reader.example.org/api/shortcut`. Never use the shared article as this destination. Expand the action and configure these fields.

   | Field | Value |
   | --- | --- |
   | Method | **POST** |
   | Headers → Authorization | Type `Bearer`, then one space, then select the **Text** variable from step 4 |
   | Request Body | **JSON** |
   | Add New Field → Text | Use `url` as the field name and the **Article URL** variable as the value |

6. **Set Variable** to save **Contents of URL** as **Response**. Add **Get Dictionary Value** for `ok` in **Response**. Use **If** the Boolean is true, **Show Notification** with “Saved”. Under **Otherwise**, get the dictionary value `error` from **Response** and **Show Alert** with that value or “Couldn’t confirm. Check your connection and try again.” End the If. Keep the success notification inside the true branch.

## Use it

In Safari tap **Share → Save to lazy-read**. Allow access to your library’s host and notifications when prompted. Try a second app that shares a link with text. “Saved” confirms that the library has the link. A repeat keeps the existing Inbox position or restores an archived article to Recently saved. Open lazy-read online to download the article before going offline.

If Shortcuts stops with a network error, reconnect and share again. A retry is safe even if the previous response was lost. For invalid input, share only one public HTTPS link. After too many attempts, wait one minute. For a key error, check the header and space after Bearer. If the key is lost or revoked, create a fresh key in Settings and replace the Text field.

**Revoke key** disables Shortcut saves without signing you out. Signing out leaves the Shortcut active. The key permits saving only and cannot read your library.
