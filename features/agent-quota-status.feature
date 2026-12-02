Feature: Agent quota status
  As an agent working in Pi
  I want to ask how much quota each subscription has left
  So that I can pick a model that can still do the work

  Scenario: The agent receives the remaining allowance of every connected subscription
    Given these quota snapshots exist:
      | subscription                | window  | remaining | resets-in |
      | Claude subscription         | 5-hour  | 40%       | 3h 10m    |
      | ChatGPT Codex subscription  | weekly  | 82%       | 4d 3h     |
      | GitHub Copilot subscription | monthly | 0%        | 6d 4h     |
    When the agent asks for the quota status
    Then the quota status reports "Claude subscription" with 40% left
    And the quota status reports "ChatGPT Codex subscription" with 82% left
    And the quota status reports "GitHub Copilot subscription" as exhausted until the reset in "6d 4h"

  Scenario: The agent can ask about one subscription only
    Given the developer is signed in to the "openai-codex" provider
    When the agent asks for the quota status of "openai-codex"
    Then the quota status reports only the "ChatGPT Codex subscription"

  Scenario: An unreadable subscription is reported as unknown and not as exhausted
    Given the quota snapshot of the "Claude subscription" cannot be read
    When the agent asks for the quota status
    Then the quota status reports "Claude subscription" as unknown
    And the quota status does not report "Claude subscription" as exhausted

  Scenario: The quota status contains no secrets
    Given the developer is signed in to the "github-copilot" provider
    When the agent asks for the quota status
    Then the quota status contains no access token
    And the quota status contains no account email address

  Scenario: The agent is told the quota status exists before it delegates work
    Given the quota extension is loaded
    When a new agent session starts
    Then the agent instructions advise checking the quota status before launching a subagent
