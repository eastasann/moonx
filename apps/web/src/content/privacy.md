Last updated: 28 November 2026

moonx is a web app for planning a local business, from a self analysis to an idea's validation and a business plan. moonx is operated by dwnfrc ("we", "us"). This policy explains what personal information moonx keeps, why, who can see it, and what you can do about it. It follows the Philippine Data Privacy Act of 2012 (Republic Act No. 10173).

moonx is invite-only. You can use it only after someone invites you by email.

## What we keep

**Your account.** Your email address, your display name, your profile photo if you add one, your time zone, your theme setting, the workspace you opened last, when you signed up and when you last used moonx. If you sign in with a password, we keep only a hash of it, never the password itself. If you sign in with Google, we receive from Google your email address and whether Google has verified it, your name, your Google photo and your Google account ID. We do not keep your Google photo or any Google access tokens.

**Your sign-ins.** For each signed-in session, the IP address and browser information (user agent). A session ends 29 to 30 days after you last use it, when you log out, or when your account is suspended or deleted. Changing or setting your password ends your sessions on your other devices, and resetting it ends all of them. To protect sign-in and other actions from abuse, moonx counts attempts per IP address or per account, and keeps each count with that IP address or account ID and the time of the last attempt.

**What you write.** Your self analysis, your ideas and their validation, the numbers you enter, your plans, comments and decisions. For each change, the change history keeps who made it, when, the value before and after, and whether it was made on a phone-sized screen. When one person changes the same item by hand again within 10 minutes of their last change, the changes are usually kept as one. Your self analysis can include personal matters, such as the income you hope for.

**Notifications.** The notifications moonx shows you, such as a mention in a comment.

**Invitations.** When someone invites you, we keep your email address, the role you were invited to, who invited you, when the invitation expires and whether it was accepted.

**Technical records.** Our servers log each request: the time, the kind of request (such as opening a page or saving an idea, not the full address), the result, your account ID, your IP address and, for a change, whether it was made on a phone-sized screen. These logs do not contain what you write or your email address. When something fails, an error report goes to our error monitoring service, Sentry. It carries your account ID and technical details of the error. It does not carry your cookies, what you typed, your answers or the addresses of invitation and password links. Error reports from your browser go directly to Sentry, which can see your IP address.

## How we use it

- To run moonx for you and your workspaces: sign-in, saving your work, showing it to the people you work with, building your Pitch Deck PDF.
- To send you two kinds of email: invitations and password resets. We do not send marketing email.
- To keep moonx secure and working: limiting repeated attempts, finding the cause of errors.
- To count how moonx is used. These counts are numbers only, such as how many ideas were created in a month. Counting does not read your answers, comments or other text, only states such as which decision was recorded.

## Who can see it

**People in your workspaces.** Members of a workspace see its ideas, plans and comments, with the name and photo of whoever wrote them. Viewers can read and comment but not edit. Only a workspace's Owners see its members' email addresses.

**Your self analysis is yours.** No one else sees it until you share it with a workspace you choose. Owners and Members of that workspace can then read it and comment on it. Viewers cannot. You can stop sharing at any time. Only you see its change history.

**Your profile photo.** Your photo is stored at a long, random web address. Anyone who has that address can open the photo. moonx shows it to the people in your workspaces.

**moonx's operators.** Operators invite people and manage accounts and templates. The operator screens show your name, email address, account dates, status and how many workspaces you are in. They also list workspaces (name, Owners, member and idea counts, last use) and all invitations. They do not show what you write. An operator can join any workspace by inviting themselves, without its Owner's approval, and then appears among its members.

**The people who run moonx.** A small number of people who keep moonx running can access its database, using two-factor sign-in.

**AI tools you choose.** moonx does not send your data to any AI service. When you use Export for AI, you copy or download the text yourself and paste it where you choose. When you import an AI's reply, moonx reads it in your browser before you save anything.

## Services we use

- Google Cloud: runs the app and stores profile photos and backups in Singapore. It also keeps the server logs, which are not limited to Singapore.
- Neon: hosts the database, in Singapore.
- Resend: sends the invitation and password reset emails.
- Sentry: receives the error reports described above.
- GitHub: runs the daily backup, the daily removal of ended sessions and old counts of attempts, and the monthly usage counts.
- Google: signs you in when you choose Google, under Google's own privacy policy.

Your information is stored outside the Philippines, mainly in Singapore. GitHub, Google, Resend and Sentry may process it in other countries.

## How long we keep it

- Your account and your self analysis: until you delete your account.
- Your sign-in records: until the session ends. When it ends because you log out, change, set or reset your password, or your account is suspended or deleted, its record is removed at once. A session that ends after 29 to 30 days without use is removed by a daily cleanup, usually within a day.
- Counts of attempts: once a day has passed since the last attempt, a daily cleanup removes the count, usually within two days of that attempt. Often it goes sooner: after its time limit (at most an hour) has passed, moonx removes it while counting new attempts of the same kind.
- What you write in workspaces, with its change history: as long as the workspace exists, also after you delete your account (see below).
- Server logs: 30 days.
- Backups: a daily copy of the database, each kept for 30 days. If we ever restore the database to an earlier point, the copy from before the restore is also kept for 30 days.
- Error reports and email delivery records: as long as Sentry and Resend keep them under their plans.
- Invitation links stop working after 7 days, and password reset links after 1 hour. The invitation record stays in the workspace's invitation list.

## Deleting your account

You can delete your account yourself on the Account page. This removes your email address, name, photo, password, Google sign-in, sessions, notifications, your self analysis with its comments and history, and your personal workspace if no one else is in it. Invitations you sent that are still open are cancelled. Your email address is also removed from invitations sent to you.

Team workspaces stay, even ones where no one else is left, and so does what you wrote in them, so the work of the people you worked with stays whole. It then shows as written by "Deleted user". If you are the last Owner of a workspace that others use, hand that role to someone else first.

Deleted information leaves our backups within 30 days.

## Cookies and your device

moonx uses one cookie to keep you signed in, and a short-lived one while you sign in with Google. We do not use advertising or analytics cookies, and moonx loads no third-party scripts.

moonx keeps its app files on your device so it opens fast and can tell you when you are offline. It does not keep your data there. Your browser also remembers two small display choices, such as whether you closed the tip about adding moonx to your Home Screen. Until you close the tab, it also remembers where you scrolled on each page.

## How we protect it

All connections use encryption (HTTPS). Neon and Google Cloud encrypt the data they store for moonx. Passwords are stored only as hashes. Changing or resetting your password signs you out on your other devices. The backup and usage-count jobs read the database with a read-only account, and the backup job can only add files, never delete them. The daily cleanup job can only delete sessions that have ended and counts of attempts more than a day old. It cannot read them, so it never sees an IP address or browser information. If a security incident affects your information, we will tell you.

## Your rights

Under the Data Privacy Act, you have the right to be informed about how your information is processed, to access it, to object to its processing, to have it corrected, to have it erased or blocked, to receive a copy in a portable form, and to claim damages. You can also file a complaint with the National Privacy Commission.

You can do much of this yourself in moonx:

- Correct your name, photo and time zone on the Account page.
- Download your self analysis with Export for AI. Owners and Members can also export an idea's validation and a plan, and anyone in a workspace can download its Pitch Deck as a PDF.
- Delete your account on the Account page.

For anything else, including questions about this policy, ask the person who invited you. They can reach moonx's operators.

## Changes to this policy

When we change this policy, we update this page and the date at the top.
