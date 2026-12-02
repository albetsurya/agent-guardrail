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
        Case {
            name: "matching agent and resource",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "ALLOW",
        },
        Case {
            name: "cross-tenant request",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"other-org"}),
            expected: "DENY",
        },
        Case {
            name: "delegated subject on fixture allowlist",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"alice"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "ALLOW",
        },
        Case {
            name: "delegated subject outside fixture allowlist",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"bob"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "DENY",
        },
        Case {
            name: "invalid delegation subject type",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"service","id":"alice"}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "INVALID",
        },
        Case {
            name: "delegation missing subject",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "INVALID",
        },
        Case {
            name: "nested delegation rejected",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"delegation":{"subject":{"type":"human","id":"alice"},"delegation":{"subject":{"type":"human","id":"bob"}}},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "INVALID",
        },
        Case {
            name: "unregistered agent",
            input: json!({"principal":{"type":"agent","id":"unknown-agent"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "DENY",
        },
        Case {
            name: "revoked agent explicit deny",
            input: json!({"principal":{"type":"agent","id":"revoked-agent"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "DENY",
        },
        Case {
            name: "wrong target resource",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"private-calendar"},"tenant":"org-demo"}),
            expected: "DENY",
        },
        Case {
            name: "wrong action",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.delete"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "DENY",
        },
        Case {
            name: "missing action identifier",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "INVALID",
        },
        Case {
            name: "wrong principal type",
            input: json!({"principal":{"type":"human","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo"}),
            expected: "INVALID",
        },
        Case {
            name: "unexpected top-level field",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"},"tenant":"org-demo","is_admin":true}),
            expected: "INVALID",
        },
        Case {
            name: "missing tenant",
            input: json!({"principal":{"type":"agent","id":"calendar-assistant"},"action":{"id":"calendar.event.create"},"resource":{"id":"team-calendar"}}),
            expected: "INVALID",
        },
    ]
}

fn field<'a>(value: &'a Value, path: &[&str]) -> Result<&'a str> {
    let mut current = value;
    for key in path {
        current = current
            .get(*key)
            .with_context(|| format!("missing field {}", path.join(".")))?;
    }
    current
        .as_str()
        .with_context(|| format!("field {} must be a string", path.join(".")))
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
    let action: cedar_policy::EntityUid = r#"Action::"calendar.event.create""#.parse()?;

    let malformed_context = Context::from_json_value(json!({"tenant": 42}), None)?;
    let principal: cedar_policy::EntityUid = r#"Agent::"malformed-context-agent""#.parse()?;
    let resource: cedar_policy::EntityUid = r#"Calendar::"team-calendar""#.parse()?;
    let malformed_request =
        Request::new(principal, action, resource, malformed_context, Some(schema));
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
    cedar_policy_decision(policy, schema, input)
}

fn cedar_policy_decision(
    policy: &PolicySet,
    schema: &Schema,
    input: &Value,
) -> Result<&'static str> {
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

#[derive(Default)]
struct OpaInitializationMetrics {
    engine_create_ns: u128,
    module_compile_ns: u128,
    runtime_initialize_ns: u128,
    policy_data_initialize_ns: u128,
}

impl OpaEvaluator {
    async fn load(wasm_path: &str) -> Result<Self> {
        let wasm =
            fs::read(wasm_path).with_context(|| format!("read OPA Wasm module at {wasm_path}"))?;
        let (evaluator, _) = Self::load_from_bytes(&wasm).await?;
        Ok(evaluator)
    }

    async fn load_from_bytes(wasm: &[u8]) -> Result<(Self, OpaInitializationMetrics)> {
        let mut metrics = OpaInitializationMetrics::default();

        let started = std::time::Instant::now();
        let config = wasmtime::Config::new();
        let engine = wasmtime::Engine::new(&config)?;
        metrics.engine_create_ns = started.elapsed().as_nanos();

        let started = std::time::Instant::now();
        let module = wasmtime::Module::new(&engine, wasm)?;
        metrics.module_compile_ns = started.elapsed().as_nanos();

        let mut store = wasmtime::Store::new(&engine, ());
        let started = std::time::Instant::now();
        let runtime = Runtime::new(&mut store, &module).await?;
        metrics.runtime_initialize_ns = started.elapsed().as_nanos();

        let data = Value::Object(serde_json::Map::new());
        let started = std::time::Instant::now();
        let policy = runtime.with_data(&mut store, &data).await?;
        metrics.policy_data_initialize_ns = started.elapsed().as_nanos();

        Ok((Self { store, policy }, metrics))
    }

    async fn decision(&mut self, validator: &Validator, input: &Value) -> Result<String> {
        if !validate_input(validator, input) {
            return Ok("INVALID".to_owned());
        }
        self.policy_decision(input).await
    }

    async fn policy_decision(&mut self, input: &Value) -> Result<String> {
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

fn percentile(sorted: &[u128], percentile: f64) -> u128 {
    if sorted.is_empty() {
        return 0;
    }
    let index = (((sorted.len() - 1) as f64) * percentile).ceil() as usize;
    sorted[index.min(sorted.len() - 1)]
}

fn summarize_batch_samples(samples_ns: &[u128], operations_per_sample: usize) -> Value {
    let mut sorted = samples_ns.to_vec();
    sorted.sort_unstable();
    let count = sorted.len();
    let mean = if count == 0 {
        0.0
    } else {
        sorted.iter().map(|value| *value as f64).sum::<f64>() / count as f64
    };
    let variance = if count == 0 {
        0.0
    } else {
        sorted
            .iter()
            .map(|value| {
                let delta = *value as f64 - mean;
                delta * delta
            })
            .sum::<f64>()
            / count as f64
    };
    let total_ns: u128 = samples_ns.iter().sum();
    let total_operations = count * operations_per_sample;
    json!({
        "sample_kind": "batch_mean_latency",
        "operations_per_sample": operations_per_sample,
        "sample_count": count,
        "p50_batch_ns": percentile(&sorted, 0.50),
        "p95_batch_ns": percentile(&sorted, 0.95),
        "p99_batch_ns": percentile(&sorted, 0.99),
        "mean_batch_ns": mean,
        "stddev_batch_ns": variance.sqrt(),
        "mean_ns_per_operation": mean / operations_per_sample as f64,
        "operations_per_second": if total_ns == 0 {
            0.0
        } else {
            (total_operations as f64) * 1_000_000_000.0 / total_ns as f64
        },
        "raw_batch_samples_ns": samples_ns
    })
}

async fn run_benchmark(
    cedar_policy: &PolicySet,
    cedar_schema: &Schema,
    validator: &Validator,
    opa: &mut OpaEvaluator,
    iterations: usize,
    repetitions: usize,
    wasm_path: &str,
) -> Result<()> {
    anyhow::ensure!(
        iterations >= 1_000,
        "benchmark iterations must be at least 1000"
    );
    anyhow::ensure!(repetitions >= 3, "benchmark repetitions must be at least 3");

    let all_cases = cases();
    let valid_cases: Vec<&Case> = all_cases
        .iter()
        .filter(|case| validate_input(validator, &case.input))
        .collect();

    // Correctness gate: no timing begins unless the complete fixture still agrees.
    for case in &all_cases {
        let cedar = cedar_decision(cedar_policy, cedar_schema, validator, &case.input)?;
        let opa_result = opa.decision(validator, &case.input).await?;
        anyhow::ensure!(
            cedar == case.expected && opa_result == case.expected && cedar == opa_result,
            "correctness gate failed for {}: expected {}, Cedar {}, OPA {}",
            case.name,
            case.expected,
            cedar,
            opa_result
        );
    }
    opa.assert_undefined_is_not_a_decision().await?;

    // Warm both engines before recording any samples.
    for case in &valid_cases {
        for _ in 0..1_000 {
            std::hint::black_box(cedar_policy_decision(
                cedar_policy,
                cedar_schema,
                &case.input,
            )?);
            std::hint::black_box(opa.policy_decision(&case.input).await?);
            let _ = cedar_decision(cedar_policy, cedar_schema, validator, &case.input)?;
            std::hint::black_box(opa.decision(validator, &case.input).await?);
        }
    }

    let mut results = serde_json::Map::new();
    for case in &all_cases {
        let mut cedar_samples = Vec::new();
        let mut opa_samples = Vec::new();
        let mut cedar_policy_samples = Vec::new();
        let mut opa_policy_samples = Vec::new();
        let mut schema_validation_samples = Vec::new();

        if validate_input(validator, &case.input) {
            for repetition in 0..repetitions {
                let start = std::time::Instant::now();
                for _ in 0..iterations {
                    std::hint::black_box(validator.is_valid(&case.input));
                }
                schema_validation_samples.push(start.elapsed().as_nanos());

                if repetition % 2 == 0 {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = cedar_policy_decision(cedar_policy, cedar_schema, &case.input)?;
                    }
                    cedar_policy_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = opa.policy_decision(&case.input).await?;
                    }
                    opa_policy_samples.push(start.elapsed().as_nanos());
                } else {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = opa.policy_decision(&case.input).await?;
                    }
                    opa_policy_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = cedar_policy_decision(cedar_policy, cedar_schema, &case.input)?;
                    }
                    cedar_policy_samples.push(start.elapsed().as_nanos());
                }
            }
            for repetition in 0..repetitions {
                // Samples are batch durations, not per-request tail-latency observations.
                if repetition % 2 == 0 {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        std::hint::black_box(cedar_decision(
                            cedar_policy,
                            cedar_schema,
                            validator,
                            &case.input,
                        )?);
                    }
                    cedar_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = opa.decision(validator, &case.input).await?;
                    }
                    opa_samples.push(start.elapsed().as_nanos());
                } else {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = opa.decision(validator, &case.input).await?;
                    }
                    opa_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        let _ = cedar_decision(cedar_policy, cedar_schema, validator, &case.input)?;
                    }
                    cedar_samples.push(start.elapsed().as_nanos());
                }
            }
        }

        results.insert(
            case.name.to_owned(),
            json!({
                "expected": case.expected,
                "request_valid": validate_input(validator, &case.input),
                "schema_validation_only": summarize_batch_samples(
                    &schema_validation_samples,
                    iterations
                ),
                "cedar_policy_only": summarize_batch_samples(
                    &cedar_policy_samples,
                    iterations
                ),
                "opa_wasm_policy_only": summarize_batch_samples(
                    &opa_policy_samples,
                    iterations
                ),
                "cedar_end_to_end": summarize_batch_samples(&cedar_samples, iterations),
                "opa_wasm_end_to_end": summarize_batch_samples(&opa_samples, iterations)
            }),
        );
    }

    let output = json!({
        "benchmark_kind": "synthetic_fixture_warm_evaluation",
        "warning": "Not production capacity data. Samples are batch mean latency, not per-request p95/p99. Invalid requests are validated but not sent to policy evaluation.",
        "iterations_per_sample": iterations,
        "repetitions": repetitions,
        "warmup_iterations_per_valid_case": 1000,
        "case_count": all_cases.len(),
        "valid_policy_case_count": valid_cases.len(),
        "invalid_request_cases_are_not_timed_as_policy_evaluation": true,
        "environment": {
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "available_parallelism": std::thread::available_parallelism()
                .map(|count| count.get())
                .unwrap_or(1),
            "rustc_version": env::var("RUSTC_VERSION").unwrap_or_else(|_| "not-provided".to_owned()),
            "opa_version": env::var("OPA_VERSION").unwrap_or_else(|_| "not-provided".to_owned()),
            "cargo_lock_sha256": env::var("CARGO_LOCK_SHA256").unwrap_or_else(|_| "not-provided".to_owned()),
            "wasm_module_bytes": fs::metadata(wasm_path).map(|metadata| metadata.len()).ok(),
            "executable_bytes": env::current_exe()
                .ok()
                .and_then(|path| fs::metadata(path).ok())
                .map(|metadata| metadata.len())
        },
        "results": results
    });

    fs::create_dir_all("build")?;
    fs::write(
        "build/benchmark-results.json",
        serde_json::to_vec_pretty(&output)?,
    )?;
    println!("Benchmark results written to build/benchmark-results.json");
    println!(
        "Note: this fixture benchmark reports batch-mean latency only; it does not provide per-request p95/p99 or cold-start measurements."
    );
    Ok(())
}

async fn run_scale_check(
    scale_dir: &str,
    cedar_schema: &Schema,
    validator: &Validator,
) -> Result<()> {
    for size in [10, 100, 1000] {
        let directory = format!("{scale_dir}/{size}");
        let cedar_source = fs::read_to_string(format!("{directory}/policy.cedar"))
            .with_context(|| format!("read generated Cedar policy for size {size}"))?;
        let cedar_policy: PolicySet = cedar_source
            .parse()
            .with_context(|| format!("parse generated Cedar policy for size {size}"))?;
        let mut opa = OpaEvaluator::load(&format!("{directory}/policy.wasm")).await?;
        let corpus: Value = serde_json::from_slice(
            &fs::read(format!("{directory}/requests.json"))
                .with_context(|| format!("read scale request corpus for size {size}"))?,
        )?;
        let cases = corpus
            .as_array()
            .context("scale request corpus must be a JSON array")?;
        anyhow::ensure!(
            cases.len() == 7,
            "scale workload {size} must contain exactly seven cases"
        );

        for case in cases {
            let name = case
                .get("name")
                .and_then(Value::as_str)
                .context("scale case missing name")?;
            let expected = case
                .get("expected")
                .and_then(Value::as_str)
                .context("scale case missing expected outcome")?;
            let input = case.get("input").context("scale case missing input")?;
            anyhow::ensure!(
                validate_input(validator, input),
                "scale case {name} at size {size} failed JSON Schema validation"
            );
            let cedar = cedar_policy_decision(&cedar_policy, cedar_schema, input)?;
            let opa_result = opa.policy_decision(input).await?;
            anyhow::ensure!(
                cedar == expected && opa_result == expected && cedar == opa_result,
                "scale correctness failed (size={size}, case={name}): expected {expected}, Cedar {cedar}, OPA {opa_result}"
            );
        }
        println!(
            "Scale correctness passed: {size} independent permits, {} cases.",
            cases.len()
        );
    }
    Ok(())
}

async fn run_scale_benchmark(
    scale_dir: &str,
    cedar_schema: &Schema,
    validator: &Validator,
    iterations: usize,
    repetitions: usize,
) -> Result<()> {
    anyhow::ensure!(
        iterations >= 1_000,
        "scale benchmark iterations must be at least 1000"
    );
    anyhow::ensure!(
        repetitions >= 3,
        "scale benchmark repetitions must be at least 3"
    );

    let mut workloads = serde_json::Map::new();
    for size in [10, 100, 1000] {
        let directory = format!("{scale_dir}/{size}");
        let cedar_source = fs::read_to_string(format!("{directory}/policy.cedar"))?;
        let cedar_parse_start = std::time::Instant::now();
        let cedar_policy: PolicySet = cedar_source
            .parse()
            .with_context(|| format!("parse generated Cedar policy for size {size}"))?;
        let cedar_policy_parse_ns = cedar_parse_start.elapsed().as_nanos();

        let wasm_path = format!("{directory}/policy.wasm");
        let wasm_read_start = std::time::Instant::now();
        let wasm_bytes = fs::read(&wasm_path)
            .with_context(|| format!("read OPA Wasm module at {wasm_path}"))?;
        let opa_wasm_read_ns = wasm_read_start.elapsed().as_nanos();
        let (mut opa, opa_initialization) = OpaEvaluator::load_from_bytes(&wasm_bytes).await?;

        let corpus: Value =
            serde_json::from_slice(&fs::read(format!("{directory}/requests.json"))?)?;
        let cases = corpus.as_array().context("scale corpus must be an array")?;
        anyhow::ensure!(
            cases.len() == 7,
            "scale workload {size} must contain seven cases"
        );

        let mut case_results = serde_json::Map::new();
        for case in cases {
            let name = case
                .get("name")
                .and_then(Value::as_str)
                .context("case name missing")?;
            let expected = case
                .get("expected")
                .and_then(Value::as_str)
                .context("expected outcome missing")?;
            let input = case.get("input").context("case input missing")?;

            let cedar_result = cedar_policy_decision(&cedar_policy, cedar_schema, input)?;
            let opa_result = opa.policy_decision(input).await?;
            anyhow::ensure!(
                cedar_result == expected && opa_result == expected,
                "scale benchmark correctness gate failed (size={size}, case={name}): expected {expected}, Cedar {cedar_result}, OPA {opa_result}"
            );
            anyhow::ensure!(
                validate_input(validator, input),
                "scale case {name} is invalid against shared JSON Schema"
            );

            for _ in 0..1_000 {
                std::hint::black_box(cedar_policy_decision(&cedar_policy, cedar_schema, input)?);
                std::hint::black_box(opa.policy_decision(input).await?);
            }

            let mut cedar_samples = Vec::with_capacity(repetitions);
            let mut opa_samples = Vec::with_capacity(repetitions);
            let mut cedar_e2e_samples = Vec::with_capacity(repetitions);
            let mut opa_e2e_samples = Vec::with_capacity(repetitions);

            for repetition in 0..repetitions {
                if repetition % 2 == 0 {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        std::hint::black_box(cedar_policy_decision(
                            &cedar_policy,
                            cedar_schema,
                            input,
                        )?);
                    }
                    cedar_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        std::hint::black_box(opa.policy_decision(input).await?);
                    }
                    opa_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        anyhow::ensure!(
                            validate_input(validator, input),
                            "schema validation failed during scale timing"
                        );
                        std::hint::black_box(cedar_policy_decision(
                            &cedar_policy,
                            cedar_schema,
                            input,
                        )?);
                    }
                    cedar_e2e_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        anyhow::ensure!(
                            validate_input(validator, input),
                            "schema validation failed during scale timing"
                        );
                        std::hint::black_box(opa.policy_decision(input).await?);
                    }
                    opa_e2e_samples.push(start.elapsed().as_nanos());
                } else {
                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        std::hint::black_box(opa.policy_decision(input).await?);
                    }
                    opa_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        std::hint::black_box(cedar_policy_decision(
                            &cedar_policy,
                            cedar_schema,
                            input,
                        )?);
                    }
                    cedar_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        anyhow::ensure!(
                            validate_input(validator, input),
                            "schema validation failed during scale timing"
                        );
                        std::hint::black_box(opa.policy_decision(input).await?);
                    }
                    opa_e2e_samples.push(start.elapsed().as_nanos());

                    let start = std::time::Instant::now();
                    for _ in 0..iterations {
                        anyhow::ensure!(
                            validate_input(validator, input),
                            "schema validation failed during scale timing"
                        );
                        std::hint::black_box(cedar_policy_decision(
                            &cedar_policy,
                            cedar_schema,
                            input,
                        )?);
                    }
                    cedar_e2e_samples.push(start.elapsed().as_nanos());
                }
            }

            case_results.insert(
                name.to_owned(),
                json!({
                    "expected": expected,
                    "cedar_policy_only": summarize_batch_samples(&cedar_samples, iterations),
                    "opa_wasm_policy_only": summarize_batch_samples(&opa_samples, iterations),
                    "cedar_end_to_end": summarize_batch_samples(&cedar_e2e_samples, iterations),
                    "opa_wasm_end_to_end": summarize_batch_samples(&opa_e2e_samples, iterations)
                }),
            );
        }

        let manifest: Value =
            serde_json::from_slice(&fs::read(format!("{directory}/manifest.json"))?)?;
        workloads.insert(
            size.to_string(),
            json!({
                "manifest": manifest,
                "cedar_policy_parse_ns": cedar_policy_parse_ns,
                "opa_wasm_read_ns": opa_wasm_read_ns,
                "opa_wasmtime_engine_create_ns": opa_initialization.engine_create_ns,
                "opa_wasm_module_compile_ns": opa_initialization.module_compile_ns,
                "opa_runtime_initialize_ns": opa_initialization.runtime_initialize_ns,
                "opa_policy_data_initialize_ns": opa_initialization.policy_data_initialize_ns,
                "cedar_policy_source_bytes": cedar_source.len(),
                "opa_wasm_module_bytes": wasm_bytes.len(),
                "case_results": case_results
            }),
        );
    }

    let output = json!({
        "benchmark_kind": "synthetic_policy_count_scale_warm_evaluation",
        "warning": "Synthetic policy-count scaling only; not production capacity data. Construction timings exclude OPA CLI Rego-to-Wasm compilation. Percentiles are batch-duration percentiles, not per-request latency percentiles.",
        "iterations_per_sample": iterations,
        "repetitions": repetitions,
        "warmup_iterations_per_case": 1000,
        "environment": {
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "available_parallelism": std::thread::available_parallelism()
                .map(|count| count.get())
                .unwrap_or(1),
            "rustc_version": env::var("RUSTC_VERSION")
                .unwrap_or_else(|_| "not-provided".to_owned()),
            "opa_version": env::var("OPA_VERSION")
                .unwrap_or_else(|_| "not-provided".to_owned()),
            "cargo_lock_sha256": env::var("CARGO_LOCK_SHA256")
                .unwrap_or_else(|_| "not-provided".to_owned())
        },
        "workloads": workloads
    });

    fs::create_dir_all("build")?;
    fs::write(
        "build/scale-benchmark-results.json",
        serde_json::to_vec_pretty(&output)?,
    )?;
    println!("Scale benchmark results written to build/scale-benchmark-results.json");
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let policy_source =
        fs::read_to_string("policies/agentguardrail.cedar").context("read Cedar policy file")?;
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

    let args: Vec<String> = env::args().skip(1).collect();
    let wasm_path = args
        .iter()
        .find(|arg| !arg.starts_with("--"))
        .cloned()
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

    if args.iter().any(|arg| arg == "--scale-check") {
        let scale_dir = args
            .iter()
            .position(|arg| arg == "--scale-dir")
            .and_then(|index| args.get(index + 1))
            .map(String::as_str)
            .unwrap_or("build/scale-workloads");
        run_scale_check(scale_dir, &cedar_schema, &validator).await?;
    }

    let repetitions = args
        .iter()
        .position(|arg| arg == "--repetitions")
        .and_then(|index| args.get(index + 1))
        .map(|value| value.parse::<usize>())
        .transpose()?
        .unwrap_or(10);

    if args.iter().any(|arg| arg == "--benchmark") {
        let iterations = args
            .iter()
            .position(|arg| arg == "--iterations")
            .and_then(|index| args.get(index + 1))
            .map(|value| value.parse::<usize>())
            .transpose()?
            .unwrap_or(100_000);
        run_benchmark(
            &cedar_policy,
            &cedar_schema,
            &validator,
            &mut opa,
            iterations,
            repetitions,
            &wasm_path,
        )
        .await?;
    }

    if args.iter().any(|arg| arg == "--scale-benchmark") {
        let scale_dir = args
            .iter()
            .position(|arg| arg == "--scale-dir")
            .and_then(|index| args.get(index + 1))
            .map(String::as_str)
            .unwrap_or("build/scale-workloads");
        let scale_iterations = args
            .iter()
            .position(|arg| arg == "--scale-iterations")
            .and_then(|index| args.get(index + 1))
            .map(|value| value.parse::<usize>())
            .transpose()?
            .unwrap_or(10_000);
        run_scale_benchmark(
            scale_dir,
            &cedar_schema,
            &validator,
            scale_iterations,
            repetitions,
        )
        .await?;
    }
    Ok(())
}
