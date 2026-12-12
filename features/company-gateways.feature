Feature: Company gateway status
  As a developer whose company serves models through its own gateway
  I want to see what the gateway is, whether it answers and how long my access key stays valid
  So that I notice an expired key or an unreachable gateway before my work fails

  Scenario: An Azure API Management gateway is recognised from its address
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ●"

  Scenario: An Azure API Management gateway is recognised from its subscription key
    Given the current model uses the custom provider "corp-llm" served from "llm.corp.example"
    And the provider sends an API Management subscription key
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ●"

  Scenario: A custom provider that is not recognised shows whether it answers
    Given the current model uses the custom provider "corp-llm" served from "llm.corp.example"
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm gateway ●"

  Scenario: A gateway that does not answer is shown offline
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the gateway does not answer
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ○ offline"

  Scenario: A provider built into Pi is not shown as a company gateway
    Given the current model uses Pi's built-in provider "anthropic"
    When the model footer is displayed
    Then the footer shows no gateway entry

  Scenario: The footer shows how long the access key from Pi's sign-in stays valid
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the developer signed in to "corp-llm" through Pi with an access key valid for 47 minutes
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ● key valid 47m"

  Scenario: An expired access key that cannot be renewed is flagged
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the developer signed in to "corp-llm" through Pi with an access key that expired 5 minutes ago
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ● key expired"
    And "key expired" is shown in the "error" colour

  Scenario: An expired access key that Pi can renew is not flagged
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the developer signed in to "corp-llm" through Pi with a renewable access key that expired 5 minutes ago
    And the gateway answers
    When the model footer is displayed
    Then the gateway entry shows "corp-llm Azure APIM ● key renews on use"

  Scenario: A refused model request is reported as refused access, not as a used-up quota
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the gateway answers
    And the gateway has refused the latest model request from "corp-llm"
    When the agent asks for the gateway status of "corp-llm"
    Then the gateway status reads "corp-llm (Azure APIM gateway): reachable; access refused"

  Scenario: A LiteLLM gateway is recognised from its answers and shows the key's budget
    Given the current model uses the custom provider "team-llm" served from "llm.corp.example"
    And the developer signed in to "team-llm" through Pi with an access key valid for 12 days
    And the gateway answers
    And the gateway reports that the key spent 31 of 50 USD with the budget resetting in 9 days
    And the latest model response from "team-llm" came from LiteLLM
    When the model footer is displayed
    Then the gateway entry shows "team-llm LiteLLM ● budget 62% ⟳ 9d  key valid 12d"

  Scenario: The quota status describes a LiteLLM gateway with its budget in money
    Given the current model uses the custom provider "team-llm" served from "llm.corp.example"
    And the developer signed in to "team-llm" through Pi with an access key valid for 12 days
    And the gateway answers
    And the gateway reports that the key spent 31 of 50 USD with the budget resetting in 9 days
    And the latest model response from "team-llm" came from LiteLLM
    When the agent asks for the gateway status of "team-llm"
    Then the gateway status starts with "team-llm (LiteLLM gateway): reachable"
    And the gateway status includes "budget 62% used (31.00 of 50.00 USD), resets in 9d"
    And the gateway status ends with "key valid for 12d"

  Scenario: The access key never appears in the gateway status
    Given the current model uses the custom provider "corp-llm" served from "corp-llm.azure-api.net"
    And the developer signed in to "corp-llm" through Pi with an access key valid for 47 minutes
    And the gateway answers
    When the agent asks for the gateway status of "corp-llm"
    Then the gateway status does not contain the access key
