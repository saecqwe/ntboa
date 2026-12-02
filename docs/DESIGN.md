# NTBOA Design & UI Standards

## 1a. Screen review checklist

- **States:** loading, empty, error (with an action button), and only the root-cause banner when two things fail
- **Numbers:** empty metrics show "—" not fake zeros; consistent formats
- **Clarity:** one-sentence purpose, one primary action, every message says what to do next, no duplicate labels
- **Visual:** readable secondary text, muted disabled/"coming soon" items, no large pointless blank space, nothing clipped
- **Responsive:** works at phone width, buttons easy to tap
- **Consistency:** same names, buttons, and spacing across screens

## 1b. Acceptance checks — Admin Dashboard (Overview)

- **Firebase / Auth disconnected:** exactly one banner with a sign-in or reconnect action, KPIs show "—", no secondary "couldn't load" error bar
- **No evaluations yet:** chart and recent evaluations table collapse to a small empty state
- **Firestore / API failure while connected:** one error banner with a "Try again" action button
