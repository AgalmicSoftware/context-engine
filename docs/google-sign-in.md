# Sign in with Google

"Continue with Google" signs a person in with a login file that is kept in
their own Google account. This page says what that means, what it costs in
trust, and how to turn it on for a site of your own.

It needs no service run by Context Engine and no change to a Session Worker.

## What happens

A [login file](passkey-wallet.md#login-file-sign-in-without-a-passkey) holds the
12 words an account's key comes from. Normally the person saves it to their
device and chooses it again to sign in. With Google, the site keeps it for them:

1. The person presses **Continue with Google**. Google's own page opens and
   asks which Google account to use and, the first time, for permission to
   "see, create, and delete its own configuration data in your Google Drive".
2. Google returns to the site with an access token. For about an hour,
   that token opens one hidden folder in that person's Google Drive.
   Google keeps a separate folder for each app and Google account.
   Other apps cannot open it.
3. The site looks in that folder for the login file.
   - **None there (first time):** the browser makes a new login file at random,
     saves it to the folder, and reads it back.
   - **One there:** the browser reads it.
4. The browser signs in with that file, exactly as "Login with file" does.

From step 4 on the account is an ordinary Context Engine account: the same key,
the same signatures, the same abilities as a passkey account or a login file
chosen from the device. No Worker, contract or other participant can tell how
the person signed in, and nothing from Google reaches a Session Worker.

The same Google account gives the same Context Engine account on every device
and in every session of the same site. A Google account that has not signed in
there before gets a new, empty account, with nothing said: a person with two
Google accounts who picks the other one by mistake will not see their answers.
The email in the top right shows which Google account they are in.

### What the site shows

- The log-in window opens with **Google**, **Passkey** and **Login file**.
  On the homepage and About page, **All** uses the site's Google setting.
  Selecting a specific session uses that session's setting.
  On a phone, Google opens in the same tab and returns you to the page
  you started on. On desktop, Google opens in a separate window when the
  browser allows it.
  The help button on the Google card says "Your login file is kept in
  your Google account. Anyone with access to that Google account can sign in."
  A site with no Google client, and a session that left Google out, show the
  other two cards.
- In setup, choose **Sign in before entering keys** to avoid typing keys twice.
  Setup and Admin try a separate window first. If it is blocked, you can
  cancel and stay on the form. If you continue, keep this tab open. The
  browser keeps ordinary setup fields and unsent answers in this tab.
  Re-enter API keys and group passwords and choose local files again.
- If you pressed **Submit** on typed answers or reviewed interview drafts,
  finish signing in to send them without pressing **Submit** again. Return
  to the same tab. Canceling sign-in leaves your answers unsent.
- Signing in from the account menu leaves drafts unsent. Select **Continue it**
  to reopen an interview you started while signed out. If the interview
  changed or the account also has a draft, review which draft to keep before
  submitting. Keep any unopened link so you can reopen it after signing in.
- In Admin, only the same admin returning to the same session and Worker
  within five minutes can recover unsaved Settings changes through this
  flow. Review them before pressing Save. Finish separate tasks such as
  uploading files or managing invitations before leaving.
- Signed in, the account button in the top right shows the Google account's
  email in place of the short address. Only that person's browser shows it: the
  browser keeps the email locally and can return it to Google to select the
  same account on renewal or download.
- The account menu has **Download login file**. It reads the file from Google
  again and saves a copy to the device. With that copy the account signs in by
  "Login with file", with no Google account. See "Keep a copy" below.
- The browser stays signed in for 7 days, as with any login file, then asks
  again. For an account kept with Google, the "LOGIN FILE" window that opens at
  a Submit offers **Continue with Google** beside **Login with file**.
  If the browser blocks the window, you can finish in the same tab with
  the original account. Check the draft and press Submit again on return.
- Signed out, Google always asks which Google account to use; the site names
  none. Only the signed-in page names its own account's, for the 7-day renewal
  and the download.
- **Disconnect** signs out and forgets which Google account was used, so the
  next person at that browser is asked which Google account is theirs.

## What you are trusting

Read this before you offer it to participants.

- **The Google account is the account.** Anyone who can sign in to the person's
  Google account can sign in as them here: someone who knows its password, has
  its unlocked phone, or administers it. A school or company that runs the
  Google account can reach it.
- **Google can read the file.** It is stored as it is, not encrypted under
  anything only the person knows. A passkey account has no such copy anywhere.
- **The file kept with Google has no password.** The account's key sits
  unencrypted in the Google account's hidden folder, so whoever controls that
  Google account controls the Context Engine account. A login file a person
  makes themselves can be given a password; this one cannot.
- **The words are not made from Google's data.** They are random and made in the
  browser. What Google tells an app about a person (an ID, an email) is known to
  Google and to every app the person uses with Google, so a key worked out from
  it would be no secret. The file is stored with Google, not derived from
  Google.
- **A signed-in browser holds the key for 7 days**, as with any login file. A
  script running in the site's own origin in that time could take it. It was
  6 hours before; 7 days is a longer time in which the next person at a shared
  computer finds the account still signed in. Tell people on shared computers
  to press **Disconnect** when they are done. See
  [passkey-wallet.md](passkey-wallet.md#login-file-sign-in-without-a-passkey).
- **The access token** passes through the page once. The site never stores it
  and sends it to Google's addresses only (`www.googleapis.com`). It opens that
  one folder and tells the site the person's email; it cannot read the rest of
  their Drive, their mail or anything else. Google hands it over in the address
  of its window, so the browser's own history may keep that address for the
  hour the token works: on a shared computer, someone who opens the history in
  that hour could use it to read the login file. Another reason to offer this
  for people's own devices.
- **Who may block it.** A Google Workspace administrator can stop their people
  from using the app. Google refuses to sign in inside other apps' built-in
  browsers (a link opened inside a chat or mail app): the person opens the link
  in Safari or Chrome instead, as for passkeys.

### Keep a copy

The folder belongs to the app's connection to the person's Google account. If
the person removes that connection (Google Account → Security → third-party
connections), or deletes the app's hidden data in Google Drive's settings,
Google deletes the file, and the account can then not be signed in to again
from Google. **Download login file** is the way to keep the account whatever
happens to the Google account. A downloaded copy is a login file like any
other: whoever holds it holds the account.

## Where it shows

The button shows where the site has a Google client ID, and nowhere else:

| Site | Client ID |
| --- | --- |
| Context Engine's own site (`contextengine.sh`) | Built in (`CONTEXT_ENGINE_GOOGLE_CLIENT_ID` in `client/src/utilities/session/googleSignIn.ts`). |
| Any other site | `REACT_APP_CE_GOOGLE_CLIENT_ID` in the site's build. Without it there is no button. |
| Any site, switched off | `REACT_APP_CE_GOOGLE_CLIENT_ID=off` in the build: no button anywhere, Context Engine's own site included. |

A client ID is not a secret. Google ties each one to the site addresses its
owner registered, so Context Engine's ID works on Context Engine's site only,
and yours on yours. There is no client secret anywhere in this flow.

### One session can leave it out

A session's admin can untick **Offer Google sign-in**, under **Access and identity** on
`/new` and in Session Settings. It is ticked unless they untick it. Unticked,
that session's log-in window shows no "Continue with Google". The box appears
only on a site that has a Google client ID, for a session whose Session Worker
keeps the choice (`googleSignInEnabled` in its settings; a Worker that does
lists `google_sign_in_switch_v1`).

A session on an older Worker shows no "Continue with Google" at all: its admin
has no box to untick, so the log-in window offers nothing they could not
remove. Updating the session's Worker brings the card and the box together.
The page asks the Worker once when the session comes into view, and shows the
card when it answers. An on-chain session, which has no such box, offers
Google as the site does, and so does the log-in window with no session in
view. A private
session's choice reaches a visitor who has not signed in yet, with the few
settings signing in needs.

The switch hides an offer. It is not a rule about who may take part: an
account made with Google is an account like any other, so a person who
already has one can still sign in to that session with its downloaded login
file, and is asked for Google again when their 7 days end. A session that
must keep certain people out uses its access settings, as for every account.

## Set it up for your own site

You need a Google account that will own the registration, and about half an
hour. Google renames the pages of its console from time to time; the steps
below name what to do on each.

**Never move a site people already use to another Google Cloud project.** The
hidden folder belongs to the app's registration at Google (the project the
client ID was made in). Under another project's client ID Google shows an
empty folder, so every returning person would be given a new, empty account.
Treat the client ID itself as permanent too. For the same reason, use one
project for testing and another for the real site, and expect accounts made
while testing not to carry over.

### 1. Make a project and turn on Google Drive

1. Open the [Google Cloud console](https://console.cloud.google.com/) and make
   a new project.
2. Under **APIs & Services → Library**, find **Google Drive API** and enable
   it. Without it, sign-in fails at the folder with "Google sign-in needs its
   own folder in your Google account."

### 2. Describe the app (the consent screen)

Under **Google Auth Platform** (older consoles: **APIs & Services → OAuth
consent screen**):

1. **Branding:** the app's name as people should see it, a support email, and
   later your site's home page and privacy policy.
2. **Audience:** choose **External**. It starts in **Testing**: only the Google
   accounts you list as test users (up to 100) can sign in, and they are asked
   for permission again every 7 days. That is enough to try it.
3. **Data Access:** add the scope `.../auth/drive.appdata`. Google lists it as
   non-sensitive. It is the only one the site asks for: asked together with
   `openid` and `email`, Google shows the folder as a tick box that starts
   unticked, and a first sign-in then fails until the person ticks it. The
   email shown in the account menu comes from Drive, under the same scope.

### 3. Make the client

Under **Clients** (older consoles: **Credentials → Create credentials → OAuth
client ID**), make a client of type **Web application**:

- **Authorized JavaScript origins:** your site's address, for example
  `https://sessions.example.org`.
- **Authorized redirect URIs:** the same address followed by
  `/oauth/google-callback.html`, for example
  `https://sessions.example.org/oauth/google-callback.html`. Google matches it
  exactly: no wildcards, and `www.` or a trailing slash makes it a different
  address. List every address the site is served at.

For work on your own computer, add `http://localhost:3000` and
`http://localhost:3000/oauth/google-callback.html` (your dev server's port) to
the **test** project's client.

Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). Ignore the
client secret: this flow does not use one.

### 4. Give the client ID to the site's build

Set it where the client is built (your host's build settings, or `client/.env`
locally), then build and deploy the site:

```
REACT_APP_CE_GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
```

The button now shows in the log-in window. Sign in with one of your test
accounts, sign out, and sign in again: the address in the account menu must be
the same both times.

### 5. Open it to everyone

In **Branding**, use a public home page that describes the app and links to
your privacy policy on the same domain. Check both links while signed out.
The pages at `/privacy/` and `/terms/` describe contextengine.sh. If you host
your own site, adapt the notices, operator and support contact in
`client/public/privacy/index.html` and `client/public/terms/index.html` before
publishing. Explain how the app uses the hidden Drive folder, the login file
and the email address, and how a person can remove their data.

In **Audience**, choose **Publish app** and check for **In production**.
A successful sign-in by a test user does not establish public access. Check
with a Google account outside the test list. A workplace can also restrict
which apps its accounts use.

Google reviews the app name and logo separately. Confirm the domain in
Google Search Console and follow the
[brand verification steps](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification).
After approval, check whether Google asks you to publish the branding.

## How it is built

- `client/src/utilities/session/googleSignIn.ts`: the client ID for this site,
  opening Google's window in the press, and the browser's note of which account
  is kept with Google (`localStorage` key `ce:googleLoginFile:v1`: an address
  and an email, nothing else).
- `client/src/utilities/session/googleLoginFile.ts`, loaded on the press:
  Google's sign-in address, waiting for its answer, and the folder's three calls
  (list, create, read) and one for the account's email.
- `client/oauth/google-callback.html` and `googleCallback.ts` handle both
  return paths at the same registered URL. Run `node scripts/google-sign-in-smoke.mjs`
  against the built client. Add `--webkit` for WebKit. The smoke test supplies
  local replies for Google, Drive and the session without using an account.

Points that are easy to get wrong:

- **No script of Google's runs on the site.** The site's Content-Security-Policy
  allows its own scripts only, so the flow is a plain window to
  `accounts.google.com` (`response_type=token`) and plain `fetch` calls to
  `www.googleapis.com`. Google describes this token-in-the-address flow as kept
  for older apps; it has announced no end date. If it is withdrawn, the
  replacement is Google's own sign-in script served from a separate subdomain
  that holds no account data.
- **The tab keeps the destination.** Only a random state travels to Google.
  The tab verifies it once against its five-minute request, drops the
  callback URL parameters and restores the session on this site. It never
  stores Google's access token. Keys, files and link fragments stay out
  of the return address.
- **A separate window opens on the press.** Browsers open a window
  only in answer to a press, so the empty window opens first and is sent to
  Google once the code has loaded.
- **The popup matches a random `state`.** The callback page passes
  Google's answer to the waiting tab over a `BroadcastChannel`, which only pages
  of the same site share, then removes it from its own address and closes. The
  waiting tab takes only an answer that carries the `state` it made (256 random
  bits), so a page that opens the callback address with a token of its own
  choosing is ignored.
- **What signs in is what Google holds.** A new file is saved and then read
  back, and the read copy is the one used. If two devices each make a file at
  the same first moment, both then take the older one. Google's list of the
  folder can be a moment behind a new file; the file is then read by the ID
  Google gave it when it was saved.
- **A file is made only at a fresh sign-in.** When the page already shows an
  account (the file is needed again, or is being downloaded) and the chosen
  Google account holds no file for it, nothing is made there and the person is
  told to choose the Google account they signed in with.

## Not in this version

- A Google account does not prove anything to a Session Worker: a session
  cannot yet require "one answer per Google account". That would need the
  Worker to check a statement signed by Google; the
  [OpenPubkey](https://github.com/openpubkey/openpubkey) pattern is the
  candidate.
- Moving an account kept with Google (or any login-file account) under a
  passkey, keeping its history.
