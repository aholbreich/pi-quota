@wip
Feature: Quota footer placement
  As a developer running several Pi extensions
  I want to choose how the quota appears in the footer
  So that it never hides another extension's footer

  Scenario: By default the quota has its own row beneath the current model
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When a session starts
    Then the quota row shows "DeepSeek 14.20 USD"
    And the quota is not in the shared status line

  Scenario: Status mode adds the quota to the shared status line and keeps Pi's footer
    Given the quota footer mode is "status"
    And the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When a session starts
    Then the shared status line shows "DeepSeek 14.20 USD"
    And Pi's own footer is unchanged

  Scenario: The quota moves to the shared status line when another extension takes over the footer
    Given the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    And a session has started
    When another extension takes over the footer
    Then the shared status line shows "DeepSeek 14.20 USD"
    And the quota does not take the footer back after a model change

  Scenario: Segment mode hands the quota to a footer host
    Given the quota footer mode is "segment"
    And a footer host is running
    And the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When a session starts
    Then the footer host receives a right-aligned quota segment showing "DeepSeek 14.20 USD"
    And the quota is not in the shared status line
    And Pi's own footer is unchanged

  Scenario: Segment mode uses the shared status line until a footer host appears
    Given the quota footer mode is "segment"
    And the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    When a session starts
    Then the shared status line shows "DeepSeek 14.20 USD"

  Scenario: A local model removes the quota from the shared status line
    Given the quota footer mode is "status"
    And the current model uses the "DeepSeek account balance"
    And the balance is 14.20 USD
    And a session has started
    When the developer switches to the local model "llama.cpp/local-qwen3.6-35b-a3b"
    Then the quota is not in the shared status line
