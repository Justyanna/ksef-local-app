# Agent Workflow Rules

## Mandatory Task Workflow

Every task — no matter how small — must follow these steps in order:

### 1. Plan First
Before writing any code or tests, create a written plan that covers:
- What the task requires and what success looks like
- Which files and components will be touched
- The approach and any design decisions
- Potential risks or edge cases

Use the `todo_write` tool to record the plan as steps.

### 2. Plan Review (Subagent)
After drafting the plan, spawn a `reviewer` subagent and ask it to:
- Check the plan for correctness and completeness
- Identify missing steps, incorrect assumptions, or risky decisions
- Suggest improvements before any code is written

Do not proceed to writing tests until the reviewer approves or you have resolved all raised concerns.

### 3. Write Tests First
Write failing tests that cover the intended behavior **before** writing the implementation:
- Unit tests for individual functions or components
- Integration tests for interactions between parts
- Edge-case tests for identified risks

Confirm that the new tests fail (as expected) before moving on.

### 4. Write Code
Implement the feature or fix to make the failing tests pass:
- Follow the existing code conventions and patterns
- Keep changes minimal and focused on the task
- Do not modify unrelated code

### 5. Verify Tests Pass
Run the full relevant test suite and confirm:
- All new tests now pass
- No previously passing tests have regressed
- Lint and type checks pass if the project has them

Only mark the task complete after this step succeeds.
