Feature: Quota diagnostics
  As a developer whose quota shows as unknown
  I want a report that explains every step of reading quota
  So that I can find the cause, or share the report without exposing secrets

  Scenario: The report names the Pi and Node versions
    When the developer runs the "/quota diagnose" command
    Then the report shows the Pi version
    And the report shows the Node version

  Scenario: The report shows the quota cache in use
    Given the developer is signed in to these providers:
      | provider       |
      | github-copilot |
    When the developer runs the "/quota diagnose" command
    Then the report shows the quota cache "Pi profile"

  Scenario: A cache failure is reported apart from the provider outcome
    Given SQLite is unavailable
    And the developer is signed in to these providers:
      | provider       |
      | github-copilot |
    When the developer runs the "/quota diagnose" command
    Then the report shows the quota cache "memory only" because "SQLite unavailable"
    And the report shows the latest read of the "GitHub Copilot subscription" as "success"

  Scenario Outline: The report shows why the latest quota read failed
    Given the developer stored a DeepSeek API key in Pi
    And DeepSeek answers the quota read with "<answer>"
    When the developer runs the "/quota diagnose" command
    Then the report shows the latest read of the "DeepSeek account balance" as "<outcome>"

    Examples:
      | answer             | outcome          |
      | a refusal          | HTTP 401         |
      | a server error     | HTTP 503         |
      | no answer in time  | timed out        |
      | no connection      | network failure  |
      | an unknown reply   | unexpected reply |
      | its balance        | success          |

  Scenario: A provider without a sign-in is not read
    Given the developer is not signed in to the "github-copilot" provider
    When the developer runs the "/quota diagnose" command
    Then the report shows the "GitHub Copilot subscription" as "not connected"
    And the report shows the latest read of the "GitHub Copilot subscription" as "not attempted"

  Scenario: The report marks a quota snapshot older than the refresh interval as stale
    Given the latest quota snapshot of the "Claude subscription" is 6 minutes old
    And the latest quota read of the "Claude subscription" failed
    And the refresh interval is 5 minutes
    When the developer runs the "/quota diagnose" command
    Then the report shows the quota snapshot of the "Claude subscription" as "6m old, stale"

  Scenario: The report reuses a snapshot inside the refresh interval
    Given the latest quota snapshot of the "Claude subscription" is 30 seconds old
    And the refresh interval is 5 minutes
    When the developer runs the "/quota diagnose" command
    Then no new quota snapshot is read
    And the report shows the quota snapshot of the "Claude subscription" as "30 seconds old, fresh"

  Scenario: The report describes stored logins by kind and validity
    Given Pi stores a ChatGPT login that expires in 2 hours and was issued by "https://auth.openai.com/"
    When the developer runs the "/quota diagnose" command
    Then the report describes the stored login of "openai-codex" as "oauth, expires in 2h, refresh token stored, issuer auth.openai.com"

  Scenario: The report describes a company gateway by host, header names and key source
    Given Pi has a custom provider "corp-llm" at "https://corp-llm.azure-api.net/openai/deployments"
    And the "corp-llm" provider sends its key in the "Ocp-Apim-Subscription-Key" header
    And the "corp-llm" provider gets its key from the command "az account get-access-token"
    When the developer runs the "/quota diagnose" command
    Then the report describes the custom provider "corp-llm" as "host corp-llm.azure-api.net"
    And the report describes the custom provider "corp-llm" as "headers Ocp-Apim-Subscription-Key"
    And the report describes the custom provider "corp-llm" as "key from command az"
    And the report describes the custom provider "corp-llm" as "gateway Azure APIM (host azure-api.net)"

  Scenario: The report tells whether a key variable is set without showing its value
    Given Pi has a custom provider "corp-llm" at "https://llm.example.com/v1"
    And the "corp-llm" provider gets its key from the environment variable "CORP_LLM_KEY"
    And the environment variable "CORP_LLM_KEY" is set
    When the developer runs the "/quota diagnose" command
    Then the report describes the custom provider "corp-llm" as "key from environment variable CORP_LLM_KEY (set)"

  Scenario: The report contains no secrets
    Given Pi stores a company login issued by "https://login.microsoftonline.com/7d3c1f0e-tenant/v2.0"
    And Pi has a custom provider "corp-llm" at "https://corp-llm.azure-api.net/openai/deployments?api-version=2025-01"
    And the "corp-llm" provider sends its key in the "Ocp-Apim-Subscription-Key" header
    And the "corp-llm" provider gets its key from the command "az account get-access-token --tenant 7d3c1f0e-tenant"
    And the developer stored a DeepSeek API key in Pi
    And DeepSeek answers the quota read with "a refusal"
    When the developer runs the "/quota diagnose" command
    Then the report contains no stored key, token, header value, command argument, tenant ID or full address
