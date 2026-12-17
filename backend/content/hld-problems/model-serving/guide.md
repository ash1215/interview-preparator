**Numbers to give when asked.** 500 models, 100k requests per second in total, a few models take 70% of the traffic. Latency targets from 20 ms (small models) to 2 seconds (large models). GPUs are expensive and scarce. Models are updated weekly; rollbacks must be quick. 99.9% availability.

**Expected components.** Model registry with versions and metadata; a deployment controller (canary, shadow, rollback); inference servers with dynamic batching; autoscaling on queue depth and latency, with scale to zero for rarely used models; a request router and gateway with authentication, quotas and per-model queues; a GPU scheduler; a feature store for online features; metrics, logging of inputs and outputs for drift detection.

**Key trade-offs.** Dynamic batching raises throughput but adds latency. Cold-start of large models (load time) against idle cost. One model per replica vs several models sharing a GPU. Canary on real traffic with automatic rollback on error rate or quality metrics. Multi-tenant isolation (noisy neighbours).

**Strong signals.** Starts from the latency and traffic skew; uses queue length for autoscaling instead of CPU; separates the control plane from the data plane; designs the rollback path; mentions monitoring of prediction quality, not only errors.

**Pitfalls.** A single shared cluster with no quotas; autoscaling on CPU for GPU workloads; no versioned rollback; logging all payloads with no regard for privacy.

**Hint ladder.**
1. Which models need the most careful capacity planning, and why?
2. What do you do when a new model version is slower or worse than the old one?
3. What happens when one team sends ten times its usual traffic?

**Deep dives by area.** Partitioning: model placement, sharding very large models across GPUs. Fault tolerance: replica failures, regional failover, graceful degradation to a smaller model. Observability and security: drift and quality metrics, access control per model, audit.

**Follow-ups.** A/B tests between models; batch inference jobs; cost attribution per team.
