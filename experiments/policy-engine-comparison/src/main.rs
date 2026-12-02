use anyhow::{Context as _, Result};
use cedar_policy::{Authorizer, Context, Decision, Entities, PolicySet, Request, Schema};
use jsonschema::{Draft, Validator};
use opa_wasm::{wasmtime, DefaultContext, Policy, Runtime};
use serde_json::{json, Value};
use std::{env, fs};

struct Case {
    name: &'static str,
    input: Value,
    expected: &'static str,
}

fn cases() -> Vec<Case> {
    vec![
        Case { name: "matching agent and resource", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "ALLOW" },
        Case { name: "cross-tenant request", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"other-org"}), expected: "DENY" },
        Case { name: "delegated subject on fixture allowlist", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"alice"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "ALLOW" },
        Case { name: "delegated subject outside fixture allowlist", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"bob"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "DENY" },
        Case { name: "invalid delegation subject type", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"service","id":"alice"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "INVALID" },
        Case { name: "delegation missing subject", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "INVALID" },
        Case { name: "nested delegation rejected", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"alice"},"delegation":{"subject":{"type":"human","id":"bob"}}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "INVALID" },
        Case { name: "unregistered agent", input: json!({"principal":{"type":"agent","id":"unknown-agent"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "DENY" },
        Case { name: "revoked agent explicit deny", input: json!({"principal":{"type":"agent","id":"revoked-agent"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "DENY" },
        Case { name: "wrong target resource", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"private-calendar"},"tenant":"org-demo"}), expected: "DENY" },
        Case { name: "wrong action", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.delete"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "DENY" },
        Case { name: "missing action identifier", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "INVALID" },
        Case { name: "wrong principal type", input: json!({"principal":{"type":"human","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}), expected: "INVALID" },
        Case { name: "unexpected top-level field", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo","is_admin":true}), expected: "INVALID" },
        Case { name: "missing tenant", input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"}}), expected: "INVALID" },
    ]
}

fn field<'a>(value: &'a Value, path: &[&str]) -> Result<&'a str> {
    let mut current = value;
    for key in path {
        current = current.get(*key).with_context(|| format!("missing field {}", path.join(".")))?;
    }
    current.as_str().with_context(|| format!("field {} must be a string", path.join(".")))
}

fn validate_input(validator: &Validator, input: &Value) -> bool {
    validator.is_valid(input)
}

fn opa_outcome(assignments: Value) -> Result<String> {
    let assignments = assignments
        .as_array()
        .context("OPA evaluation did not return a result-set array")?;
    anyhow::ensure!(
        assignments.len() == 1,
        "OPA evaluation returned {} assignments; expected exactly one",
        assignments.len()
    );

    assignments[0]
        .get("result")
        .and_then(|value| value.get("outcome"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .context("OPA result did not contain a string result.outcome")
}

fn assert_cedar_rejects_malformed_schema_data(schema: &Schema) -> Result<()> {
    let action: cedar_policy::EntityUid =
        r#"Action::"calendar.event.create""#.parse()?;

    let malformed_context = Context::from_json_value(json!({"tenant": 42}), None)?;
    let principal: cedar_policy::EntityUid =
        r#"Agent::"malformed-context-agent""#.parse()?;
    let resource: cedar_policy::EntityUid = r#"Calendar::"team-calendar""#.parse()?;
    let malformed_request = Request::new(
        principal,
        action,
        resource,
        malformed_context,
        Some(schema),
    );
    anyhow::ensure!(
        malformed_request.is_err(),
        "Cedar accepted a request whose tenant context has the wrong type"
    );

    let malformed_entities = Entities::from_json_value(
        json!([{
            "uid": {"type": "Agent", "id": "unexpected-attribute-agent"},
            "attrs": {"is_admin": true},
            "parents": []
        }]),
        Some(schema),
    );
    anyhow::ensure!(
        malformed_entities.is_err(),
        "Cedar accepted an entity with an attribute absent from its schema"
    );

    println!("Cedar rejected malformed context and entity data.");
    Ok(())
}

fn cedar_decision(
    policy: &PolicySet,
    schema: &Schema,
    validator: &Validator,
    input: &Value,
) -> Result<&'static str> {
    if !validate_input(validator, input) {
        return Ok("INVALID");
    }

    let principal = format!(r#"Agent::"{}""#, field(input, &["principal", "id"])?).parse()?;
    let action: cedar_policy::EntityUid =
        format!(r#"Action::"{}""#, field(input, &["action", "id"])?).parse()?;
    let resource = format!(r#"Calendar::"{}""#, field(input, &["resource", "id"])?).parse()?;
    let mut context_json = json!({"tenant": field(input, &["tenant"])?});
    if let Some(subject_id) = input
        .pointer("/delegation/subject/id")
        .and_then(Value::as_str)
    {
        context_json["delegatedSubjectId"] = json!(subject_id);
    }
    let context = Context::from_json_value(context_json, Some((schema, &action)))?;
    let request = Request::new(principal, action, resource, context, Some(schema))?;
    let response = Authorizer::new().is_authorized(&request, policy, &Entities::empty());

    Ok(match response.decision() {
        Decision::Allow => "ALLOW",
        Decision::Deny => "DENY",
    })
}

struct OpaEvaluator {
    store: wasmtime::Store<()>,
    policy: Policy<DefaultContext>,
}

impl OpaEvaluator {
    async fn load(wasm_path: &str) -> Result<Self> {
        let config = wasmtime::Config::new();
        let engine = wasmtime::Engine::new(&config)?;
        let wasm = fs::read(wasm_path)
            .with_context(|| format!("read OPA Wasm module at {wasm_path}"))?;
        let module = wasmtime::Module::new(&engine, wasm)?;
        let mut store = wasmtime::Store::new(&engine, ());
        let runtime = Runtime::new(&mut store, &module).await?;
        let data = Value::Object(serde_json::Map::new());
        let policy = runtime.with_data(&mut store, &data).await?;

        Ok(Self { store, policy })
    }

    async fn decision(&mut self, validator: &Validator, input: &Value) -> Result<String> {
        if !validate_input(validator, input) {
            return Ok("INVALID".to_owned());
        }

        let assignments: Value = self
            .policy
            .evaluate(&mut self.store, "agentguardrail/authz/decision", input)
            .await?;
        opa_outcome(assignments)
    }

    async fn assert_undefined_is_not_a_decision(&mut self) -> Result<()> {
        let result = self
            .policy
            .evaluate(
                &mut self.store,
                "agentguardrail/authz/undefined_probe",
                &json!({}),
            )
            .await;

        match result {
            Err(_) => {
                println!("OPA undefined probe returned an evaluation error, not a decision.");
            }
            Ok(assignments) => {
                anyhow::ensure!(
                    opa_outcome(assignments).is_err(),
                    "OPA undefined result was incorrectly accepted as an authorization decision"
                );
                println!("OPA undefined result was rejected as a non-decision.");
            }
        }

        Ok(())
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let policy_source = fs::read_to_string("policies/agentguardrail.cedar")
        .context("read Cedar policy file")?;
    let cedar_policy: PolicySet = policy_source.parse().context("parse Cedar policy")?;
    let cedar_schema = Schema::from_json_file(
        fs::File::open("schemas/cedar-schema.json").context("open Cedar schema")?,
    )
    .context("parse Cedar request schema")?;
    let request_schema: Value = serde_json::from_slice(
        &fs::read("schemas/authorization-request.v1.schema.json")
            .context("read shared request JSON Schema")?,
    )
    .context("parse shared request JSON Schema")?;
    let validator = jsonschema::options()
        .with_draft(Draft::Draft202012)
        .build(&request_schema)
        .context("compile shared request JSON Schema")?;
    assert_cedar_rejects_malformed_schema_data(&cedar_schema)?;

    let wasm_path = env::args()
        .nth(1)
        .unwrap_or_else(|| "build/policy.wasm".to_owned());
    let mut opa = OpaEvaluator::load(&wasm_path).await?;

    println!("case | expected | Cedar | OPA-Wasm");
    println!("-----|----------|-------|---------");
    let mut failures = 0;
    for case in cases() {
        let cedar = cedar_decision(&cedar_policy, &cedar_schema, &validator, &case.input)?;
        let opa_decision = opa.decision(&validator, &case.input).await?;
        println!(
            "{} | {} | {} | {}",
            case.name, case.expected, cedar, opa_decision
        );
        if cedar != case.expected || opa_decision != case.expected || cedar != opa_decision {
            failures += 1;
        }
    }

    if failures > 0 {
        anyhow::bail!("{failures} policy-engine comparison case(s) failed");
    }
    opa.assert_undefined_is_not_a_decision().await?;
    println!("All {} comparison cases passed.", cases().len());
    Ok(())
}
