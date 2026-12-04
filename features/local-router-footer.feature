Feature: Local router footer
  As a developer using a local model
  I want the footer to report whether the llama.cpp router is reachable
  So that I can tell whether the router responds without starting inference

  Scenario Outline: The quota row shows router reachability instead of quota
    Given the current model is the local model "llama.cpp/local-qwen3.6-35b-a3b"
    And the router reachability is "<reachability>"
    When the local model footer is displayed
    Then the router entry shows "<entry>" in the "<colour>" colour

    Examples:
      | reachability | entry                      | colour  |
      | reachable    | llama.cpp ● router         | success |
      | offline      | llama.cpp ○ router offline | error   |
      | unknown      | llama.cpp ? router         | dim     |

  Scenario: The router indicator disappears when the developer switches to a subscription
    Given the router indicator is visible for the current local model
    When the developer switches to a model on the "ChatGPT Codex subscription"
    Then the model footer shows no router indicator
