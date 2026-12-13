Feature: Subscription detection
  As a developer using several AI providers in Pi
  I want the extension to recognize which of my providers have a quota
  So that only real limits are tracked and shown

  Scenario Outline: A connected provider is recognized by its kind of quota
    Given the developer is signed in to the "<provider>" provider
    When the extension detects subscriptions
    Then "<provider>" is tracked as a "<kind>"
    And it is shown as "<name>"

    Examples:
      | provider       | kind            | name                        |
      | claude-code    | subscription    | Claude subscription         |
      | openai-codex   | subscription    | ChatGPT Codex subscription  |
      | github-copilot | subscription    | GitHub Copilot subscription |
      | google-ai-ultra | subscription   | Google AI Ultra plan        |
      | xai            | subscription    | Grok subscription           |
      | deepseek       | account balance | DeepSeek account balance    |

  Scenario: A local model is never tracked
    Given the developer uses the local model "llama.cpp/local-qwen3.6-35b-a3b"
    When the extension detects subscriptions
    Then no quota is tracked for "llama.cpp"

  Scenario: A provider without a sign-in is listed as not connected
    Given the developer is not signed in to the "github-copilot" provider
    When the extension detects subscriptions
    Then "github-copilot" is listed as not connected
