# Issue tracker

Issues live in this repository's GitHub Issues. Use the `gh` CLI, which finds the repository from the clone.

- **Create:** `gh issue create --title "..." --body-file <file>`
- **Read:** `gh issue view <number> --comments`
- **List:** `gh issue list --state open --json number,title,labels`
- **Label:** `gh issue edit <number> --add-label "..."` or `--remove-label "..."`
- **Close:** `gh issue close <number> --comment "..."`

Triage labels are in [triage-labels.md](triage-labels.md).

## Pull requests as a triage surface

**PRs as a request surface: yes.** A pull request from someone other than the maintainer goes through the same labels and states as an issue.

- **List:** `gh pr list --state open --json number,title,labels,author,isCrossRepository`
- **Read:** `gh pr view <number> --comments` and `gh pr diff <number>`
- **Label, comment, close:** `gh pr edit`, `gh pr comment`, `gh pr close`

Issues and pull requests share one number series, so `#42` can be either: try `gh pr view 42`, then `gh issue view 42`.

Security reports are never public issues. They go through **Report a vulnerability** on the Security tab.
