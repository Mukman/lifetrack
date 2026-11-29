# Auto-import bank and Telebirr SMS (Android)

LifeTrack cannot read your SMS by itself (phones do not allow websites to). Instead, a free Android app forwards each bank or Telebirr message to LifeTrack. LifeTrack reads the amount, who it was with, and your balance, then puts it in **Money > From SMS** for you to confirm with one tap. Nothing is added to your totals until you confirm.

Only messages that contain a money amount are kept. Codes (OTP), ads and chats are thrown away on arrival. The original SMS text is deleted from the server as soon as the app picks it up.

## One-time setup (about 5 minutes)

1. Open LifeTrack, sign in, go to **More > Auto-import SMS** and tap **Create my secret code**.
2. Tap **Copy full link**. Keep this link private: anyone with it can add items to your inbox.
3. Install a free forwarder from Google Play. Either works:
   - **SMS Forwarder** (by bogdanfinn / "SmsForwarder"): add a rule, sender contains `CBE`, `Hijra` and `127` (Telebirr); action = **Webhook**; method **POST**; URL = the link you copied; body = `{"message":"[msg]","from":"[from]"}`.
   - **MacroDroid**: new macro, trigger **SMS Received** (from the sender names above), action **HTTP Request**, POST, URL = the link, body = `{"message":"{sms_message}","from":"{sms_number}"}`, content type `application/json`.
4. Allow the app to read SMS and to run in the background (turn off battery optimisation for it, otherwise Android may stop it).
5. Send yourself a small Telebirr payment or wait for the next bank SMS. Within a minute, open LifeTrack > Money and the message appears under **From SMS**.

## Using it
- Each message shows the amount, date and who it was with. Pick **Spent / Received / Moved between my accounts**, the account (Bank, Telebirr, Cash) and a category, then **Confirm**.
- **Moved between my accounts** (for example Telebirr to bank) is recorded but not counted as income or spending.
- Balances shown under **Accounts** come from the balance printed in your latest SMS.
- Duplicates are ignored automatically.
- No forwarder? Use **Paste an SMS** in the same card.

## If a message is not understood
Messages in other wording may show the wrong category or not appear. Send me a sample (blank out your name, account number and phone number) and I will teach the parser.
