# Prompts for an AI assistant

Copy a prompt, replace the text in `<angle brackets>`, and give it to your AI assistant in the package folder. Each prompt tells the assistant which files to read and which rules to obey. The assistant also reads [AGENTS.md](AGENTS.md) (Claude Code loads it through `CLAUDE.md`). We tested these prompts with more than one AI model (README, "Tested with AI assistants").

## 1. Start a service package

File paths in these prompts are relative to the package folder.

```
Make a Node-RED service package for <AWS service> from this template folder.
Read README.md, AGENTS.md, GUIDE.md, CHECKLIST.md, and SECURITY.md first. Follow AGENTS.md step by step.
If you support skills, load the two skills of AGENTS.md "Skills". The rules of the template win over them.

Before you write code, ask me for each owner decision of AGENTS.md "Ask first". Where I give no answer, use the
recommended default and list it. Here are my answers (leave a line empty to take the default):

- SDK version: <match core (default) | a newer exact version | a caret range>
- Package name: @<your-scope>/node-red-contrib-aws-<service>. Repository: <URL>. License: <license>. Copyright holder: <name>.
- Operations: <operation>: command | run, <operation>: command | run, ...
- Resource keys (fields): <node property> -> <InputKey>, ...
- Destination keys (locked, no Override): <InputKey>, ... (for example a queue URL, an ARN, or a bucket)
- Override offered: <yes | no>
- Output: <raw response (default) | simplified value: <options>>
- Paging: <one page by default; All pages with Max pages default <n> and limit <n>>
- Size limits: <default, maximum, error code>
- Own error codes: <codes>. Errors with secret data (need a sanitizer): <operations>
- Own node properties and ranges: <name: range>, ...
- Test target: <LocalStack for development and CI, real AWS as the release gate (default)>. Region: <region>. Profile: <AWS profile>. CI gets the LocalStack secret: <yes | no>
- Core package: <from the npm registry | from the tarball /path/to/pauldeng-node-red-contrib-aws-<version>.tgz>
- Icon: <source and license>
- Release: <do not publish (default) | publish, provenance <yes | no>, publisher <who>>

Mode: <interactive: ask me | one-time: I am not available>
If one of my answers conflicts with a rule of the documents, tell me. Do not change my choice silently.
In interactive mode, ask me and wait. In one-time mode, do not stop: keep my answers (except an answer that breaks
a SECURITY.md rule: use the safe option), use the recommended default for each open decision, and list the defaults
and the conflicts in the report (AGENTS.md "Ask first").

Before each operation, read its page in the AWS SDK for JavaScript v3 API reference and the installed types
(AGENTS.md "Hard rules"). Do not write a call from memory.

Rules: async/await only (no .then/.catch, new Promise, Promise.resolve, Promise.withResolvers). Tests wait for
events, never for a fixed time. Never print the environment or the value of LOCALSTACK_AUTH_TOKEN or an AWS key.
Do not run tests against real AWS until I approve the run. Never ask for or print an access key. Do not commit, push, or publish.

Write the runtime tests against LocalStack (GUIDE.md "Run tests against LocalStack"). Run every command of
AGENTS.md "Verify" and report each one as passed, failed, or not run. List each decision that you made without me.
```

## 2. Add an operation

```
Add the operation <operationName> (<AWS API name>) to aws3-<service>.
Read GUIDE.md "The runtime: registerService" and "The editor part" first.

- command or run: <command | run>. If the response has a stream (for example Body), use run and read it (GUIDE.md).
- Fields: <node property> -> <InputKey>. Is a key a destination? <yes/no>. If yes, lock it (GUIDE.md "Destination keys").

Change these places, and only these: spec.operations in nodes/aws3-<service>.js, the OPERATIONS table, the rows and
the help in nodes/aws3-<service>.html, the example flow if it helps a user, and the tests (runtime against
LocalStack, e2e for the new rows). Add the change to CHANGELOG.md.
Then run npm run check, npm test, npm run test:coverage, and npm run test:e2e. Report each result.
A new or changed operation needs a real AWS run before the next release (prompt 5). Tell me; do not run it yourself.
```

## 3. Write the runtime tests

```
Write the runtime tests of aws3-<service>. They run against LocalStack, and against real AWS for the release gate.
Read GUIDE.md "Test the package", "Run tests against LocalStack", and "Test the time limit and a close with an AWS
client". Use selectMode, childEnv, skipReason, startLocalStack, and startNodeRed of the test kit. Give each resource a name with the prefix nrtest-<runId>-, make it in the region of the target, and delete it in after, also on failure. Do not mock the core package or the SDK.

Cover: each operation with a good input, a message that fails (check msg.error.code with a Catch node), input that is
not an object (INVALID_INPUT), the resource lock with Override off and on, each destination lock (INVALID_INPUT, and
INVALID_CONFIG when the node has a property for it), a bad node property (INVALID_CONFIG), the time limit (TIMEOUT) and a close during a call with a local
server that never answers, a redeploy, and the example flow with its endpoint set to LocalStack.

LocalStack needs LOCALSTACK_AUTH_TOKEN in the environment. Pass it by name only. Run the tests with it and AWS_TEST_REAL=0, and once
with `env -u LOCALSTACK_AUTH_TOKEN AWS_TEST_REAL=0 CI=` to show that they skip with a reason. Make sure that no container remains after the run.
```

## 4. Review the package before a release

```
Review this service package against CHECKLIST.md and SECURITY.md. Do not change files.
For each gate, run its "Verify with" check, or read the file that it names. Report each gate as passed, failed, or
not run, with the evidence (the command output or the file and line). Also check:
- No promise chains, new Promise, Promise.resolve, or Promise.withResolvers; no fixed waits in the tests.
- Each SDK call in run gets { abortSignal: signal }.
- No secret, endpoint, or response text in a log, a status, or msg.error.
- devDependencies has the core version from the registry, not a file: path.
List the problems first, most severe first, each with the file and the line.
```

## 5. Run the tests against real AWS

```
Run the runtime tests of aws3-<service> against real AWS. Read GUIDE.md "Run tests against real AWS" first.
Region: <region>. Profile: <AWS profile>. Use only this profile.

Do these steps in order:
1. Show me the commands that you plan to run, and the resource prefix. Then wait for my approval. Do not run anything before I approve.
2. Run: AWS_TEST_REAL=1 AWS_REGION=<region> AWS_PROFILE=<profile> npm run test:runtime
3. List the resources with the test prefix that remain. Delete each leftover, after I approve the deletion.
4. Report each test result (passed, failed, or not run), the resources that you created and deleted, and the text for the record (date, commit, region, result).

Never ask for, print, or write an access key. Do not put the environment in the output. Do not commit, push, or publish.
```

## 6. Upgrade the SDK

```
Core moved to a new AWS SDK version. Upgrade @aws-sdk/client-<service> to the same exact version.
Follow GUIDE.md "Upgrade the SDK" step by step. Show the output of npm ls @aws-sdk/core --all --parseable (one path).
Run every command of AGENTS.md "Verify", including the LocalStack tests. A real AWS run is also required after an SDK upgrade: use prompt 5. Add the change to CHANGELOG.md.
Report each result. Do not publish.
```
