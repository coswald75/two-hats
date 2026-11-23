# Bots (dashboard spec)

The leader dashboard has a Bots menu with two bots. Live pages: `/bots`, `/bots/aa`, `/bots/web`.

## AA Bot (Almost Analog Bot)

The phone and text line, (913) 513-2698. AI on the elders' phone number by voice and text, the least technically intrusive way in.

- Built: summary, the call-line announcement (live, signed-in church), and sample-only settings saved in the browser: greeting style, press 1 for a report, live topics versus emailed reports, photo intake, and a per-elder list (phone, report email, calls, texts).
- Shown as pending: text replies (waiting on Twilio registration), per-elder PIN.
- Later: store these settings per church and have the call worker read them. Real elders only after real sign-in is restored.

## Web Bot (church website chat)

A traditional chat assistant on the church website.

- Built: permissions page from ProvBot's inventory (names and counts only). Each item can be checked or unchecked and given a clearance: Public, Members, Leaders or Elders. Saved in the browser only, not enforced.
- Later: enforcement (config table plus a chat function change), only with Chris's OK. Changes to the ProvBot chat function or faq_content go through ProvBot.

### Requirement: test chat on the setup page (Chris, Nov 23, 2026)

When the Web Bot is finished, the Web Bot page must include a test chat box so whoever is setting it up can try the bot while they set it up.

- The tester picks which clearance to test as: Public, Members, Leaders or Elders.
- The test chat answers using the permissions as currently set on the page, including unsaved changes, so the tester sees how each checkbox changes the answers.
- It never posts to the live website, never writes visitor logs, and is reachable only by signed-in leaders.
- It should say plainly when an answer was withheld because of a permission, so the effect of each box is visible.
- Until then the page shows a "Coming soon: test chat" card. No working chat yet.
