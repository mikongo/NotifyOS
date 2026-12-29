# Connecting the Google Form to the CRM

Each response to the "AI Skills for 2027" form becomes a lead in Notify OS. This takes about ten minutes, once.

**Who:** someone who can edit the form, signed in to the Google account that owns it (notifytechgroup). Use a browser window signed in to only that account; Google often shows an error when several are signed in. You also need a Notify OS login that can open Admin → Integrations.

**First:** this version of Notify OS must be live.

**The response sheet stays as it is.** The form keeps recording to its Google Sheet. The script reads responses from the form, not the sheet, so sorting, editing or deleting rows there changes nothing in the CRM. Add the script from the **form**, not from the sheet's Extensions menu: there it cannot find the form.

## 1. Get the key from Notify OS
1. Open Notify OS → **Admin** → **Integrations** → **Google Form**.
2. Press **Generate key**, then **Copy**. It is shown once. Do not send it by email or chat.

## 2. Add the script to the form
1. Open the form for editing (the page with the Questions and Responses tabs).
2. Click **More** (three dots, top right) → **Apps Script**.
3. **If there is already code there, do not change or delete it.** The form promises a booking email for discovery calls, so a booking script may live here.
4. Next to **Files**, click **+** → **Script**. Name it `NotifyOS`.
5. Delete the few lines in the new file. Paste everything from [notify-os.gs](notify-os.gs) and click the **Save** icon.

## 3. Paste the key
1. On the left, click **Project Settings** (gear icon).
2. Under **Script Properties**, click **Add script property**. If some are listed already, click **Edit script properties** first.
3. Property: `NOTIFY_OS_SECRET`. Value: the key you copied.
4. Click **Save script properties**.

## 4. Switch it on
1. On the left, click **Editor** (`< >`), then the `NotifyOS` file.
2. In the list of functions at the top, choose **notifyOsSetUp**. Click **Run**.
3. Google asks for permission. Click **Review permissions** and choose the form's account. If it says the app isn't verified, click **Advanced** → **Go to (project name)**. That message appears because the script is your own. Then click **Allow**.
4. The log at the bottom should say **Connected**. This only tests the key; it creates nothing in the CRM.

## 5. Send the responses you already have (optional)
Choose **notifyOsSendEarlierResponses** and click **Run**. Each becomes a lead, and the CRM team gets one notification for each. Running it twice is safe: Notify OS ignores a response it already has.

## What happens to each response
| The person | Notify OS |
|---|---|
| Is new | Creates a lead with source "Google Form: AI Skills for 2027", saves every answer, adds a first-contact task due tomorrow and tells everyone who can edit the CRM |
| Has the same email or phone as an open lead or a contact | Changes nothing on that record. Saves the answers there as a follow-up due tomorrow and tells the owner, or everyone who can edit the CRM if there is none |
| Edits their response in Google | Adds the changed answers to the same record |

Read the answers in **CRM → Leads → Details**, or on the organisation's page for an existing contact.

Notify OS does not book discovery calls. The date and time asked for are shown with the answers.

## If something goes wrong
Nothing is lost: responses stay in Google, and the script tries again every hour. Google emails the script's owner when a run fails. The reason is in Apps Script → **Executions**.

| Message | What to do |
|---|---|
| The key is wrong | Notify OS → Integrations → Google Form → **Replace key**, then update `NOTIFY_OS_SECRET` |
| The connection is off | Generate a key in Notify OS and paste it in |
| Notify OS is busy or could not be reached | Nothing. It tries again within the hour |
| "You do not have permission" or "Specified permissions are not sufficient" | Run **notifyOsSetUp** again and allow every item. If the project has an `appsscript.json` listing `oauthScopes`, ask a developer to add the script's |

**To stop:** press **Turn off** in Notify OS, or run **notifyOsTurnOff** in the script.

**Changing the form:** rewording a question is fine. If you delete a question and add a new one, keep "name", "email" or "phone" in its title. New wording for the support choices needs a change in `google-form.ts`, or the interest will show as "not stated"; the answer itself is still saved.
