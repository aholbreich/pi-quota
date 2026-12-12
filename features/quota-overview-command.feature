Feature: Quota overview command
  As a developer with several AI subscriptions
  I want one command that shows all of them at once
  So that I can choose where to spend my next work

  Scenario: The overview lists every connected subscription with its usage windows
    Given the developer is signed in to these providers:
      | provider       |
      | claude-code    |
      | openai-codex   |
      | github-copilot |
    When the developer runs the "/quota" command
    Then the overview shows a section for each of these subscriptions:
      | name                        |
      | Claude subscription         |
      | ChatGPT Codex subscription  |
      | GitHub Copilot subscription |
    And every usage window shows its remaining allowance and reset time

  Scenario: A group-writable profile still shows the subscription's quota
    Given the developer's group can write to the Pi profile
    And the developer is signed in to these providers:
      | provider       |
      | github-copilot |
    When the developer runs the "/quota" command
    Then every usage window shows its remaining allowance and reset time
    And the developer sees a warning about group write access

  Scenario: An account balance is shown as an amount without a usage window
    Given the "DeepSeek account balance" is 14.20 USD
    When the developer runs the "/quota" command
    Then the overview shows "DeepSeek balance 14.20 USD"

  Scenario: Providers without a sign-in are listed separately
    Given the developer is not signed in to the "github-copilot" provider
    When the developer runs the "/quota" command
    Then the overview lists "GitHub Copilot" under "not connected"

  Scenario: A refresh reads fresh quota once the refresh interval has passed
    Given the latest quota snapshot of the "Claude subscription" is 6 minutes old
    And the refresh interval is 5 minutes
    When the developer runs the "/quota refresh" command
    Then a new quota snapshot of the "Claude subscription" is read

  Scenario: A refresh inside the refresh interval reuses the latest snapshot
    Given the latest quota snapshot of the "Claude subscription" is 30 seconds old
    And the refresh interval is 5 minutes
    When the developer runs the "/quota refresh" command
    Then no new quota snapshot is read
    And the overview notes that the data is 30 seconds old
