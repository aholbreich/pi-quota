@wip
Feature: Subagent quota guard
  As a developer delegating work to subagents
  I want subagent launches on an exhausted subscription to be stopped early
  So that delegated work is not lost to a quota error

  Scenario: A subagent launch on an exhausted subscription is refused with an alternative
    Given the "GitHub Copilot subscription" is exhausted until the reset in "6d 4h"
    And the "ChatGPT Codex subscription" has 82% left
    When the agent launches a subagent on "github-copilot/claude-opus-5.5"
    Then the launch is refused
    And the refusal names the reset in "6d 4h"
    And the refusal suggests a model from the "ChatGPT Codex subscription"

  Scenario: A subagent launch with unknown quota is allowed
    Given the quota snapshot of the "Claude subscription" cannot be read
    When the agent launches a subagent on "claude-code/claude-opus-5.5"
    Then the launch is allowed

  Scenario: A subagent launch on a local model is always allowed
    Given every subscription is exhausted
    When the agent launches a subagent on "llama.cpp/local-qwen3.6-35b-a3b"
    Then the launch is allowed

  Scenario: The developer can turn the guard off
    Given the "GitHub Copilot subscription" is exhausted until the reset in "6d 4h"
    And the subagent quota guard is turned off
    When the agent launches a subagent on "github-copilot/claude-opus-5.5"
    Then the launch is allowed
