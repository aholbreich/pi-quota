Feature: Google AI Ultra plan quota
  As a developer signed in to Pi with my Google AI Ultra plan
  I want to see how much of the plan's monthly allowance for coding agents is left
  So that I switch models before Gemini requests are refused

  Scenario: The monthly allowance is shown as a used allowance
    Given the developer is signed in to Pi with the Google AI Ultra plan
    And Google reports 37.5% of the monthly allowance remaining, resetting in 12 days
    When the Google AI Ultra plan quota is read
    Then the monthly usage window has 62.5% used and resets in 12 days

  Scenario: A reply without a remaining allowance and reset time is unknown
    Given the developer is signed in to Pi with the Google AI Ultra plan
    And Google reports no monthly allowance
    When the Google AI Ultra plan quota is read
    Then the Google AI Ultra plan quota is unknown

  Scenario: An expired sign-in is unknown and not renewed
    Given the developer's Google AI Ultra plan sign-in in Pi has expired
    When the Google AI Ultra plan quota is read
    Then the Google AI Ultra plan quota is unknown
    And no quota request was made

  Scenario: A Gemini API key is not a subscription
    Given the developer has only a Gemini API key stored in Pi
    When the Google AI Ultra plan quota is read
    Then the Google AI Ultra plan quota is unknown
    And no quota request was made
