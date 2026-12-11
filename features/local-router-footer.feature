Feature: Local router footer
  As a developer using a local model
  I want the footer to report whether the local router is reachable
  So that I can tell whether the router responds without starting inference

  Scenario Outline: The quota row shows router reachability instead of quota
    Given the current model is the local model "llama.cpp/local-qwen3.6-35b-a3b"
    And the router reachability is "<reachability>"
    When the model footer is displayed
    Then the router entry shows "<entry>" in the "<colour>" colour

    Examples:
      | reachability | entry                      | colour  |
      | reachable    | llama.cpp ● router         | success |
      | offline      | llama.cpp ○ router offline | error   |
      | unknown      | llama.cpp ? router         | dim     |

  Scenario: The router entry names a provider served from the developer's own machine
    Given the current model is "local-qwen4/qwen4-35b-a3b" served from the developer's own machine
    And the router reachability is "reachable"
    When the model footer is displayed
    Then the router entry shows "local-qwen4 ● router" in the "success" colour

  Scenario: A model on a provider served elsewhere shows no router indicator
    Given the current model is "remote-lab/mixtral-8x22b" served from elsewhere
    When the model footer is displayed
    Then the model footer shows no router indicator

  Scenario: The router indicator disappears when the developer switches to a subscription
    Given the router indicator is visible for the current local model
    When the developer switches to a model on the "ChatGPT Codex subscription"
    Then the model footer shows no router indicator
