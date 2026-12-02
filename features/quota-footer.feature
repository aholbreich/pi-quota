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

  Scenario: An unreadable quota is shown as unknown
    Given the current model uses the "Claude subscription"
    And its quota snapshot cannot be read
    When the footer is rendered
    Then the footer shows "Claude quota unknown"

  Scenario: A local model leaves the footer empty
    Given the current model is the local model "llama.cpp/local-qwen3.6-35b-a3b"
    When the footer is rendered
    Then the footer shows no quota entry
