# Design principles

What every screen is checked against. A deliberate exception gets an entry in
[decisions.md](decisions.md).

1. **Screens carry data, state, labels and errors.** No lead paragraphs, hints
   or callouts that restate the controls. A hint stays only if people need it
   to act and can't see it. When unsure, leave it out.
2. **Every state is designed.** Loading, empty, saving, failed, no access and
   phone each get drawn before they are built.
3. **A control shows what is saved.** While a save runs the control is
   disabled. If it fails, the control ends up showing the saved value and a
   message says what went wrong.
4. **People see what they can use.** A control someone may not use, or that
   can't do anything yet, is hidden rather than shown disabled.
5. **Use what the app has.** Existing components, tokens, icons and wording
   first. A new one needs a reason.
6. **Phones are first-class.** Every screen works at 390 pixels wide, with
   nothing cut off and nothing that needs a hover.
7. **Plain words.** Say what happened and what to do next, in the customer's
   and the crew's terms. Role names are the ones the app shows: Owner,
   Manager, Dispatcher, Contractor.
8. **Made-up people only.** Boards and shots never show a real customer,
   address, phone number or email.
