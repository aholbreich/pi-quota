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
    And the quota status gives the "Claude subscription" the verdict "usable"
    And the quota status gives the "GitHub Copilot subscription" the verdict "exhausted"

  Scenario: The agent can ask about one subscription only
    Given the developer is signed in to the "openai-codex" provider
    When the agent asks for the quota status of "openai-codex"
    Then the quota status reports only the "ChatGPT Codex subscription"

  Scenario: An unreadable subscription is reported as unknown and not as exhausted
    Given the quota snapshot of the "Claude subscription" cannot be read
    When the agent asks for the quota status
    Then the quota status reports "Claude subscription" as unknown
    And the quota status does not report "Claude subscription" as exhausted
    And the quota status gives the "Claude subscription" the verdict "unknown"

  Scenario: A snapshot just past its refresh interval still establishes the verdict
    Given these quota snapshots exist:
      | subscription        | window | remaining | resets-in |
      | Claude subscription | 5-hour | 60%       | 3h 10m    |
    And the quota snapshot of the "Claude subscription" is 3 minutes old
    When the agent asks for the quota status
    Then the quota status gives the "Claude subscription" the verdict "usable"
    And the quota status does not mark the "Claude subscription" as stale

  Scenario: A stale exhausted reading does not establish the subscription verdict
    Given these quota snapshots exist:
      | subscription                | window  | remaining | resets-in |
      | GitHub Copilot subscription | monthly | 0%        | 6d 4h     |
    And the quota snapshot of the "GitHub Copilot subscription" is stale
    When the agent asks for the quota status
    Then the quota status gives the "GitHub Copilot subscription" the verdict "unknown"

  Scenario: The agent receives alternatives with known allowance and local candidates
    Given these quota snapshots exist:
      | subscription                | window  | remaining | resets-in |
      | ChatGPT Codex subscription  | weekly  | 82%       | 4d 3h     |
      | GitHub Copilot subscription | monthly | 0%        | 6d 4h     |
    And Pi lists these models:
      | model                           |
      | openai-codex/gpt-6.2-astra      |
      | github-copilot/claude-opus-5.5  |
      | claude-code/claude-opus-5.5     |
      | llama.cpp/local-qwen3.6-35b-a3b |
    And the quota status observes that the local router is "offline"
    When the agent asks for the quota status
    Then the quota status lists the "ChatGPT Codex subscription" as "openai-codex" with 1 model as a usable subscription alternative
    And the quota status lists "llama.cpp/local-qwen3.6-35b-a3b" as a local candidate
    And the quota status reports the local router as "offline"
    And the quota status does not list the "GitHub Copilot subscription" as a usable subscription alternative
    And the quota status does not list the "Claude subscription" as a usable subscription alternative
    And the quota status does not name "openai-codex/gpt-6.2-astra"

  Scenario: The agent can ask about just the local router
    Given Pi lists these models:
      | model                          |
      | llama.cpp/local-qwen3.6-35b-a3b |
    And the quota status observes that the local router is "reachable"
    When the agent asks for the quota status of "llama.cpp"
    Then the quota status reports the local router as "reachable"
    And the quota status lists "llama.cpp/local-qwen3.6-35b-a3b" as a local candidate

  Scenario: A provider served from the developer's own machine counts as a local candidate
    Given Pi lists the local model "local-qwen4/qwen4-35b-a3b" served from the developer's own machine
    And the quota status observes that the local router is "reachable"
    When the agent asks for the quota status
    Then the quota status lists "local-qwen4/qwen4-35b-a3b" as a local candidate
    And the quota status reports the "local-qwen4" router as "reachable"

  Scenario: The agent can ask about a local provider served from the developer's own machine
    Given Pi lists the local model "local-qwen4/qwen4-35b-a3b" served from the developer's own machine
    And the quota status observes that the local router is "offline"
    When the agent asks for the quota status of "local-qwen4"
    Then the quota status reports the "local-qwen4" router as "offline"
    And the quota status lists "local-qwen4/qwen4-35b-a3b" as a local candidate

  Scenario: A local override is checked without reading the subscription's quota
    Given the developer is signed in to the "openai-codex" provider
    And Pi lists the local model "openai-codex/gpt-6.2-astra" served from the developer's own machine
    And the quota status observes that the local router is "reachable"
    When the agent asks for the quota status of "openai-codex"
    Then the quota status reports the "openai-codex" router as "reachable"
    And no quota snapshot is requested for the "ChatGPT Codex subscription"

  Scenario: The quota status contains no secrets
    Given the developer is signed in to the "github-copilot" provider
    When the agent asks for the quota status
    Then the quota status contains no access token
    And the quota status contains no account email address

  Scenario: The agent is told the quota status exists before it delegates work
    Given the quota extension is loaded
    When a new agent session starts
    Then the agent instructions advise checking the quota status before launching a subagent
    And the agent instructions explain how to list the models of a usable subscription
