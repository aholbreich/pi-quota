Feature: Quota refresh interval
  As a developer who works with several AI subscriptions
  I want each subscription read as often as its usage windows need
  So that nearly used up allowance shows up quickly without asking providers needlessly

  Scenario Outline: Each subscription is read again once its own refresh interval has passed
    Given the latest quota snapshot of the "<subscription>" was read <age> minutes ago
    When Pi looks up the quota of the "<subscription>"
    Then the quota of the "<subscription>" is <result>

    Examples:
      | subscription                | age | result        |
      | Claude subscription         | 1   | reused        |
      | Claude subscription         | 2   | read again    |
      | ChatGPT Codex subscription  | 2   | read again    |
      | Grok subscription           | 9   | reused        |
      | Grok subscription           | 10  | read again    |
      | GitHub Copilot subscription | 14  | reused        |
      | GitHub Copilot subscription | 15  | read again    |
      | DeepSeek account balance    | 4   | reused        |
      | DeepSeek account balance    | 5   | read again    |

  Scenario Outline: A nearly used up usage window is read every minute
    Given the "<subscription>" has <used> used allowance in its <window> usage window
    And the latest quota snapshot of the "<subscription>" was read 1 minute ago
    When Pi looks up the quota of the "<subscription>"
    Then the quota of the "<subscription>" is <result>

    Examples:
      | subscription               | used | window | result     |
      | Claude subscription        | 80%  | 5-hour | read again |
      | Claude subscription        | 79%  | 5-hour | reused     |
      | ChatGPT Codex subscription | 96%  | weekly | read again |
      | ChatGPT Codex subscription | 95%  | weekly | reused     |

  Scenario: A rate-limited quota read waits for the time the provider asks for
    Given the provider of the "Claude subscription" rate-limited the quota read 5 minutes ago
    And the provider asked to wait 10 minutes before the next quota read
    When another Pi session looks up the quota of the "Claude subscription"
    Then the quota of the "Claude subscription" is not read

  Scenario: A rate-limited quota read without a requested wait waits twice the refresh interval
    Given the provider of the "Claude subscription" rate-limited the quota read 3 minutes ago
    When Pi looks up the quota of the "Claude subscription"
    Then the quota of the "Claude subscription" is not read

  Scenario: A rate-limited quota read is tried again after the requested wait
    Given the provider of the "Claude subscription" rate-limited the quota read 11 minutes ago
    And the provider asked to wait 10 minutes before the next quota read
    When Pi looks up the quota of the "Claude subscription"
    Then the quota of the "Claude subscription" is read again

  Scenario: A rate-limited subscription is not reported as exhausted
    Given the provider of the "Claude subscription" rate-limited the quota read 1 minute ago
    When the quota verdict of the "Claude subscription" is decided
    Then the "Claude subscription" has the verdict "unknown"
