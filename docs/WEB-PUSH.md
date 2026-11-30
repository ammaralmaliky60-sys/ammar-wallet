# Broadcast notifications

Create a OneSignal Web app using Custom Code setup. Site URL origin: https://ammaralmaliky60-sys.github.io; launch URL: https://ammaralmaliky60-sys.github.io/ammar-wallet/. Set the public App ID in src/app/broadcast.js, bump its asset versions in index.html and sw.js and update src/app/version.js. No REST API key belongs in this public repository. Send from the authenticated OneSignal dashboard to subscribed users. Test opt-in and opt-out on Android and installed iOS 16.4+ before broadcasting. The app uses a separate worker scope /ammar-wallet/push/onesignal/ to preserve offline behavior. No ledger data is passed to the SDK.

Phone push is entirely optional. The application never gates startup, financial data, or navigation on notification permission. A new permission request happens only when the user explicitly selects Enable in Settings; existing granted subscriptions are restored silently without auto-resubscribe. Local reminders remain independent.
