# All-pages redesign: where the screens differ from the reference images

The images use sample data. The app shows only what it records, starting at zero. Where an image shows something the
data model does not hold, the card below shows the nearest real figure instead. Each needs a schema change to match.

| Page | In the image | Shown instead | What is missing |
| --- | --- | --- | --- |
| Executive Dashboard | Calls reached / no answer | Calls logged per day | An outcome on call activities |
| Executive Dashboard | Goal for each person | Only where a person has a sales target | Targets entered per person |
| Executive Dashboard | Dashed target line | Only for a company target covering exactly one month | Monthly targets entered |
| Executive Dashboard | Campaign plan, proposal and expense items to approve | Pending approvals and leave requests | Those items do not go through approvals |
| Partnerships | Leads from partners | Overdue follow-ups, and partners added by quarter | A link from a lead to a partner |
| Partnerships | Meetings booked; First contact, In talks, Agreement | The statuses the app has: Prospect, Active, Paused, Ended | Pipeline stages for partners |
| People | Reviews due, birthdays | Joined this quarter, upcoming leave | Review dates and birth dates |
| People | Onboarding checklist | Recent joiners | Onboarding steps |
| Documents | To sign, expiring soon, shared with me | Added this month, could not be read, my uploads | Signatures, expiry dates, sharing records |
| Documents | Folders | Categories | Folders |
| Tasks | "3 of 5" for each area of work | Open tasks by project | A fixed period to count done against total |

## Other differences

- Sections with tabs keep the tabs above the title, as on the approved Finance Overview.
- Sales figures on the Executive Dashboard and Sales are KES deal values before tax. Other currencies are not
  converted. Accounting figures are on Finance and come from posted journals.

## Sekani chat

- Photos, camera and document attachments are shown as "Not connected yet": the agent run accepts text only. Text files
  (.txt, .md, .csv) work, because their contents are sent as part of the message, within the 4000 character limit.
- The microphone in the message bar turns speech into text for review before sending. It needs the OpenAI key.
