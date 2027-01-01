# Allpage privacy policy (draft)

> **This is a draft and is not in force.** Anything marked `[[To be added: …]]` is not decided yet. Features marked "**only after launch**" can't be used today.
>
> Effective date: [[To be added: effective date]]

This policy says what Allpage stores, why, who receives it, how long it is kept, and what you can do.

## 1. Who we are

- Operator: zolzy. Legal name: [[To be added: legal name]]
- Place of registration and address: [[To be added: place of registration and address]]
- Contact: hello@zolzy.dev
- Representatives in the EU, the UK and China: [[To be added: whether they are needed, with names and contact details]]

Two groups of people use Allpage, and this policy treats them separately:

- **Users** have an account and make pages and slides with Allpage.
- **Readers** open a link that a user sent them. They need no account.

Readers' visits and answers are collected for the user who sent the link. Who is responsible for them in law: [[To be added: the legal roles of Allpage and of the user]].

## 2. Users: what we store

**Account.** Your email, the name you enter, your interface language, when you signed up, and whether your email was confirmed. If you change your sign-in email, we also store the new one until you confirm it.

**Password.** We don't store the password itself. We store a result calculated from it with scrypt, which lets us check what you type. You can also have no password and sign in with a link sent by email.

**Signing in with Google or Microsoft (only after launch).** We ask them for three things only (openid, email, profile). We don't look at your mail, calendar or files.

- We receive: your name, your email, and the fixed ID they have for you. What Google sends also includes the web address of your picture.
- We store: which of the two you used, and that fixed ID, to recognise your account. If signing in this way makes a new account, we also store the name and email.
- We don't store: the picture, or the tokens they send.

**Company and colleagues.** Company name, brand colours, departments, members and their roles. When you invite a colleague we store their email, even if they never sign up.

**Your content.**

- Files you upload, and the text, tables and picture descriptions read from them.
- Web addresses you give us, and the text or file found there.
- The pages and slides you make, with every earlier version, translation and picture.
- Your conversations with the AI.
- Product cards and terms in your knowledge base.
- Details you enter about customers, such as name and country.

**AI usage records.** For each AI call we record who made it, for which project, when, which model, how much was used, what it cost us, how long it took, and whether it worked. Records for writing pages, writing slides and drawing pictures also hold the full text of your request or picture description. Records for reading files may hold the file name.

**Balance.** The amount, time and reason of everything added, taken or adjusted, and the balance after it. Also the monthly reminder amount you set, and which reminders were sent.

**Access tokens.** If you connect your own AI app with a token, we store the token's name, its first few characters, a check value calculated from it, when it was made and when it was last used. The full token is shown once, when you make it. We don't keep it.

**AI apps connected by signing in (only after launch).** We store the app's name and address, the company it is connected to, when it was connected and when it was last used. We store only check values of its credentials.

**Adding money (only after launch).** You pay on Stripe's page, and your card number does not pass through us. We store the amount, the time, Stripe's payment number, and the result of any refund or dispute.

**Alerts.** Your alert settings, the addresses of any WeCom or DingTalk robots you add, and where each alert was sent and whether it went out.

## 3. Readers: what we store

When a reader opens a published link, we record for the sender:

- When and how often it was opened, and which version.
- Country and city. The hosting company works these out from the IP address, and they can be wrong.
- Device and browser details, and the browser's language.
- How the reader got there, including the address of the previous page when the browser provides it.
- How long they stayed and how far they got. For slides we also record the time on each slide, and clicks on buttons such as "email", "call" and "download".
- The email the reader entered, if the sender asked for one.

**The device ID.** We store a random ID in the reader's browser to recognise the same device. One browser uses the same ID for different Allpage links at the same site address. The ID has no end date. It goes when the reader clears the site's data in the browser.

**Forms.** If a page asks questions and a reader submits answers, we store the name, the answers, the time, and a code calculated from the IP address and a key of ours. The code limits repeat submissions. Every submission is kept.

The browser also sends us its screen size and time zone. We don't store them in the visit record.

When members of the sender's company open their own company's link while signed in, the visit is not recorded.

**Who can see this.** Users who can edit the project, including the company's admins. Alerts go to the sender's email or to the group robots they set up. They may include the reader's city, device and the email they entered. If the sender has left the company, alerts may go to its admins instead.

A line at the foot of the linked page tells readers what is recorded. If the link asks for a password or an email first, the line appears after the reader gets in.

## 4. IP addresses

Our database does not store IP addresses as they are. We do:

- use them to work out country and city (the hosting company does this);
- calculate a code from them, to limit wrong passwords, password reset requests and form submissions.

A hosting company runs the site, so it sees the IP address of each visit. How long its logs are kept: [[To be added: how long the hosting company keeps logs]].

## 5. Cookies and browser storage

We have added no advertising or third-party analytics code. These are kept in the browser:

| Purpose | How long |
|---|---|
| Keeping you signed in | 30 days, renewed while you use the site |
| Security check and return address during sign-in | Until the browser is closed |
| Security check when you sign in with or link Google or Microsoft (**only after launch**) | Up to 30 minutes |
| Interface language, time zone, current company, last department chosen | 1 year |
| A reader entered the right link password | 30 days |
| The email a reader entered | 30 days |
| The slide language a reader chose | 90 days |
| The ID that recognises a reader's device | No end date |
| A user's unsent drafts and screen layout | Deleted after use, deleted when the tab closes, or kept until you clear your browser data |

Whether consent is needed first: [[To be added: how consent works in each region]].

## 6. What we use it for

- Signing you in, and storing and showing your content.
- Having the AI write, draw, translate and read files when you ask.
- Telling senders whether their link was read, and which parts.
- Sending sign-in, invitation, alert and balance emails.
- Charging, refunding and keeping accounts.
- Preventing misuse and finding faults.

The legal basis for each purpose: [[To be added: legal basis]].

Whether we use your content to train AI ourselves, and whether we sell personal information: [[To be added: the operator must confirm this before it is stated]].

## 7. Which companies receive data

| Company | What it does | What it receives |
|---|---|---|
| Vercel | Runs the site | Each request, including the IP address, and content that passes through the site |
| Neon | Database | Everything in sections 2 and 3 except original files and pictures |
| Cloudflare R2 [[To be added: confirm the live site uses it]] | Stores files | Original uploads and page pictures |
| OpenRouter, and the AI companies it passes requests to | AI writing, drawing, translation and picture reading | See below |
| Resend | Sends email | The recipient's email and the message. Alerts may include an email a reader entered |
| Google | Provides fonts | Some pages make the browser download fonts from Google, which then sees the browser's IP address |
| Google, Microsoft (**only after launch**) | Sign-in with their accounts, only if you press their button | Your browser goes to their site. They learn that you are signing in to Allpage, and see the browser's IP address |
| WeCom, DingTalk | Group alerts, only if you add a robot | Project title, customer name, and the reader's country, city, device, source and the email they entered |
| Stripe (**only after launch**) | Payments and refunds | Your email, the amount and your Allpage account number. You give your card number to Stripe directly |

**The Google and Microsoft sites (only after launch).** What you do on their sites is covered by their own privacy policies: [Google Privacy Policy](https://policies.google.com/privacy), [Microsoft Privacy Statement](https://www.microsoft.com/en-us/privacy/privacystatement).

**What the AI receives.** Your request and earlier conversation, the current page, the text of the project's files, related product cards, and your company's name or your own. Translations also send your list of terms. **When you upload a file, the pictures and scanned pages in it are sent to the AI automatically, to be turned into text.** When you add a PDF, Word or PowerPoint file or a web address to the knowledge base, its text is also sent to the AI automatically, to find product cards. Readers' visits and form answers are not passed to the AI automatically.

By default, writing uses Anthropic's Claude models and pictures use a Google model, both through OpenRouter. We may change models. How long these companies keep data, and whether they train on it: [[To be added: check the OpenRouter account settings and the rules of the companies used]].

**AI apps you connect yourself.** Once you connect an app such as Claude or ChatGPT to Allpage, it receives whatever it reads. That company's rules decide what happens next.

**Outside pictures you put in slides.** The reader's browser downloads them directly from the site they are on, and that site sees the reader's IP address.

We may also have to provide data when the law requires it: [[To be added: how such requests are handled]].

## 8. Where data is kept

- Region of the site and database: [[To be added: Vercel and Neon regions]]
- Region of the files: [[To be added: file storage region]]
- The companies above may process data outside your country. Basis for these transfers: [[To be added: transfer arrangements]]

## 9. How long we keep it

**Except where stated below, nothing is deleted automatically after a set time.** Pages, files, visit records, form answers and AI usage records stay until someone deletes them.

- Sign-in links stop working after 24 hours, password reset links after 30 minutes and invitations after 7 days. A link that has stopped working is not always deleted at once.
- An app connected by signing in stops working if it does not renew its credentials for 60 days (**only after launch**).
- How long database backups are kept: [[To be added: how long Neon keeps backups or history]]

## 10. What stays after deletion

**Withdrawing a link.** Readers can't open it any more. The page, visit records and form answers all stay. Publishing again uses the same link. We can't take back what a reader has downloaded or printed.

**Deleting a page or slides.**

- Deleted with it: all versions, the conversation, translations, page pictures, the link, visit records, form answers, and uploaded files used only in this project.
- What stays: knowledge base files and files other projects use; AI usage records, which hold the requests and picture descriptions you wrote; records of alerts sent; balance entries.
- We ask the file store to delete the files too. If that does not work at the time, a file may still be there.

**Removing a file from a project.** The AI no longer reads it. If no other project uses the file, it is deleted. Knowledge base files are not deleted. Anything already written into pages, earlier versions and conversations stays.

**Deleting a knowledge base file.** The file and the product cards read from it are deleted together. Anything already used in pages stays.

**Files uploaded but never used.** These are not deleted automatically.

**When a colleague leaves the company.** They can no longer open the company's content. The projects they made stay with the company.

**Emails and group messages already sent.** We can't take them back.

## 11. What you can do

- Change your name, email, password, language and alerts in settings.
- Download slides and uploaded files, and delete pages, slides and files. Free pages can't be downloaded today.
- Revoke access tokens and disconnect apps (disconnecting is available **only after launch**).
- Unlink Google or Microsoft under "My account" (**only after launch**). We then delete the record of that link. The name and email in your account stay.
- **You can't delete your account on the site yourself today.** To delete your account, get a copy of your data, correct it, or delete the records that section 10 says stay, write to hello@zolzy.dev.
- Balance entries may have to be kept under accounting rules: [[To be added: for how long, and what happens to them when an account is deleted]].
- How soon we reply: [[To be added: reply time]]

**Readers** who want to see or delete their records can contact the person who sent the link, or write to us. Please include the link and roughly when you opened it, so that we can find the record.

You may have other rights under the law where you live, and you may complain to a regulator: [[To be added: rights and regulators in each region]].

## 12. Security

For passwords, tokens and sign-in links we store only check values. You can give a link a password and an end date.

No website can promise complete security. Your content is not end-to-end encrypted, and the people who maintain the site can see what is in the database when they deal with a problem. Please don't upload material you have no right to use, or sensitive information you don't need.

## 13. Children

[[To be added: minimum age and how this is handled]]

## 14. When this policy changes

We will update this page and its effective date. How we announce important changes: [[To be added: how changes are announced]]

Questions? Write to hello@zolzy.dev.
