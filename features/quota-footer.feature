Feature: Quota footer
  As a developer working in Pi
  I want the footer to show thin usage bars for the subscription my current model uses
  So that I notice a running-out limit before a request fails

  Scenario: The footer shows one thin usage bar per usage window
    Given the current model uses the "ChatGPT Codex subscription"
    And its quota snapshot has these usage windows:
      | window | used | resets-in |
      | 5-hour | 28%  | 4h 24m    |
      | weekly | 21%  | 6d 14h    |
    When the footer is rendered
    Then the footer shows "Codex 5h ━━────── 28% ⟳ 4h 24m  W ━━────── 21% ⟳ 6d 14h"

  Scenario: The unused part of a usage bar is dimmed
    Given the current model uses the "ChatGPT Codex subscription"
    And its 5-hour usage window has 28% used
    When the footer is rendered
    Then the used part of the 5-hour bar is drawn with "━"
    And the unused part of the 5-hour bar is drawn dimmed with "─"

  Scenario Outline: The usage bar colour follows the used allowance
    Given the current model uses the "Claude subscription"
    And its 5-hour usage window has <used> used
    When the footer is rendered
    Then the 5-hour bar and its percentage are coloured "<colour>"

    Examples:
      | used | colour  |
      | 45%  | success |
      | 70%  | warning |
      | 90%  | error   |

  Scenario: An exhausted usage window fills the whole bar
    Given the current model uses the "GitHub Copilot subscription"
    And its monthly usage window is exhausted and resets in "6d 4h"
    When the footer is rendered
    Then the footer shows "Copilot M ━━━━━━━━ 100% ⟳ 6d 4h"

  Scenario: An account balance is shown as an amount without a bar
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When the footer is rendered
    Then the footer shows "DeepSeek 14.20 USD"

  Scenario: A stale quota snapshot is labelled with its age
    Given the current model uses the "Claude subscription"
    And its latest quota snapshot is 12 minutes old
    When the footer is rendered
    Then the footer entry ends with "12m old"

  Scenario Outline: A snapshot just past its refresh interval shows no age
    Given the current model uses the "<subscription>"
    And its latest quota snapshot is <age> minutes old
    When the footer is rendered
    Then the footer entry shows no age

    Examples:
      | subscription                | age |
      | Claude subscription         | 3   |
      | GitHub Copilot subscription | 16  |

  Scenario: An unreadable quota is shown as unknown
    Given the current model uses the "Claude subscription"
    And its quota snapshot cannot be read
    When the footer is rendered
    Then the footer shows "Claude quota unknown"

  Scenario: A local model leaves the footer empty
    Given the current model is the local model "llama.cpp/local-qwen3.6-35b-a3b"
    When the footer is rendered
    Then the footer shows no quota entry

  Scenario: The quota row sits directly beneath the current model
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When the model footer is displayed in 80 columns
    Then the quota row is immediately below the current model and shares its right edge

  Scenario: Other extension statuses share the quota row when there is room
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    And another extension shows the status "tl 0.12.0: no ledger"
    When the model footer is displayed in 80 columns
    Then the quota row starts with "tl 0.12.0: no ledger"
    And the footer has 3 rows

  Scenario: Other extension statuses move below the quota row when space is short
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    And another extension shows the status "tl 0.12.0-0-bcda3fc: no ledger in this repository"
    When the model footer is displayed in 50 columns
    Then the row below the quota row shows "tl 0.12.0-0-bcda3fc: no ledger in this repository"

  Scenario: The quota row is right-aligned in the footer
    Given the current model uses the "ChatGPT Codex subscription"
    And its 5-hour usage window has 28% used
    And the footer is 60 columns wide
    When the quota row is rendered
    Then the quota row is right-aligned within 60 columns
    And the quota row shows "Codex 5h ━━────── 28% ⟳ 4h 24m"

  Scenario: A narrow footer keeps the usage window labels and percentages
    Given the current model uses the "ChatGPT Codex subscription"
    And its quota snapshot has these usage windows:
      | window | used | resets-in |
      | 5-hour | 28%  | 4h 24m    |
      | weekly | 21%  | 6d 14h    |
    And the footer is 22 columns wide
    When the quota row is rendered
    Then the quota row is right-aligned within 22 columns
    And the quota row shows "Codex 5h 28%  W 21%"

  Scenario Outline: The quota row keeps a stale indicator when space is tight
    Given the current model uses the "Claude subscription"
    And its latest quota snapshot is 12 minutes old
    And the footer is <width> columns wide
    When the quota row is rendered
    Then the quota row shows "<entry>"

    Examples:
      | width | entry                 |
      | 30    | Claude 5h 28%  12m old |
      | 16    | 5h 28%  12m old        |
      | 10    | 5h 28% old            |

  Scenario: A very narrow footer keeps complete usage window labels and percentages when they fit
    Given the current model uses the "ChatGPT Codex subscription"
    And its quota snapshot has these usage windows:
      | window | used | resets-in |
      | 5-hour | 28%  | 4h 24m    |
      | weekly | 21%  | 6d 14h    |
    And the footer is 13 columns wide
    When the quota row is rendered
    Then the quota row shows "5h 28%  W 21%"

  Scenario: The quota row fits a wide usage window label into the available columns
    Given the current model uses the "GitHub Copilot subscription"
    And its quota snapshot has these usage windows:
      | window | used | resets-in |
      | 月     | 100% | 6d 4h     |
    And the footer is 7 columns wide
    When the quota row is rendered
    Then the quota row is right-aligned within 7 columns
    And the quota row shows "月 100%"

  Scenario: A tight quota row shortens a long window label rather than cutting the percentage
    Given the current model uses the "GitHub Copilot subscription"
    And its quota snapshot has these usage windows:
      | window  | used | resets-in |
      | Monthly | 100% | 6d 4h     |
    And the footer is 9 columns wide
    When the quota row is rendered
    Then the quota row shows "Mon… 100%"

  Scenario: The provider name is drawn with the accent colour
    Given the current model uses the "Claude subscription"
    And its 5-hour usage window has 45% used
    And the footer is 60 columns wide
    When the quota row is rendered
    Then "Claude" is drawn with the accent colour

  Scenario: A local model leaves the quota row empty
    Given the current model is the local model "llama.cpp/local-qwen3.6-35b-a3b"
    And the footer is 60 columns wide
    When the quota row is rendered
    Then the footer shows no quota entry
