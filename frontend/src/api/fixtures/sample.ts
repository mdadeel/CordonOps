import type { SampleData } from "../../domain/types";

// Generated from fixtures/corrected/*.compact.json by running the backend core (correlate, attribute,
// compute_indicator, BurnLadder, assign_severity, run_chain). F and G have no fixture in the repo; their
// chain results come from synthetic inputs and are marked synthetic.
export const SAMPLE: SampleData = {
  "objective": 0.999,
  "window": {
    "start": "2026-12-03T02:00:00+06:00",
    "end": "2026-12-03T02:05:00+06:00"
  },
  "incidents": [
    {
      "id": "INC-A",
      "scenario": "A",
      "title": "Connection pool collapsed",
      "status": "AWAITING_APPROVAL",
      "severity": "SEV-1",
      "sevReason": "page: 142x ≥ 14.4x page threshold (tier 1); burn 142x, user-visible 4260 of 30000 requests failed; blast service ledger-service",
      "detectedAt": "2026-12-03T02:01:00+06:00",
      "indicator": {
        "burn": 141.99999999999986,
        "longBurn": null,
        "shortBurn": 141.99999999999986,
        "tier": 1,
        "page": true,
        "requests": 30000,
        "errors": 4260,
        "rawErrorRate": 0.142,
        "uvErrorRate": 0.142,
        "excluded": {
          "canary-route": 0,
          "mesh-local-rate-limit": 0,
          "retried-attempt": 0
        },
        "blast": "service ledger-service",
        "ladder": [
          {
            "tier": 1,
            "long": null,
            "short": 141.99999999999986,
            "factor": 14.4,
            "firing": true,
            "action": "page"
          },
          {
            "tier": 2,
            "long": null,
            "short": null,
            "factor": 6.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 3,
            "long": null,
            "short": null,
            "factor": 3.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 4,
            "long": null,
            "short": null,
            "factor": 1.0,
            "firing": false,
            "action": "page"
          }
        ],
        "naive": 141.99999999999986,
        "pod": null
      },
      "attribution": {
        "status": "attributed",
        "object": "DestinationRule/ledger-service",
        "field": "trafficPolicy.connectionPool.tcp.maxConnections",
        "previous": "200",
        "current": "20",
        "commit": "a41f9c2",
        "mode": "pool_overflow",
        "metric": "upstream_rq_pending_overflow",
        "note": "upstream_rq_pending_overflow counts the 503s; upstream_cx_overflow is the leading indicator",
        "declined": [],
        "ruledOut": [
          "commit a41f9c2 (CFG-014b, 10 min ago) matches the mechanism but ranks lower",
          "commit 7c21e0b (CFG-009, 130 h ago) is superseded by a later change to trafficPolicy.connectionPool.tcp.maxConnections before the incident — not in force"
        ],
        "evidence": [
          {
            "kind": "metric",
            "id": "MET-A3",
            "query": "envoy_cluster_upstream_cx_overflow{'cluster': 'outbound|8080||ledger-service.payments.svc.cluster.local', 'reporter': 'source', 'workload': 'payments-api'}"
          },
          {
            "kind": "metric",
            "id": "MET-A4",
            "query": "envoy_cluster_upstream_rq_pending_overflow{'cluster': 'outbound|8080||ledger-service.payments.svc.cluster.local', 'reporter': 'source', 'workload': 'payments-api'}"
          },
          {
            "kind": "metric",
            "id": "MET-A5",
            "query": "envoy_cluster_upstream_cx_active{'cluster': 'outbound|8080||ledger-service.payments.svc.cluster.local', 'workload': 'payments-api'}"
          },
          {
            "kind": "metric",
            "id": "MET-A6",
            "query": "envoy_cluster_circuit_breakers_default_cx_open{'cluster': 'outbound|8080||ledger-service.payments.svc.cluster.local', 'workload': 'payments-api'}"
          },
          {
            "kind": "metric",
            "id": "MET-A7",
            "query": "istio_requests_total{'reporter': 'source', 'source_workload': 'payments-api', 'destination_service': 'ledger-service', 'response_code': '503', 'response_flags': 'UO'}"
          },
          {
            "kind": "metric",
            "id": "MET-A8",
            "query": "kube_deployment_status_replicas_ready{'deployment': 'ledger-service'}"
          },
          {
            "kind": "span",
            "id": "SPN-A3",
            "query": "trace tr-a01 span a1-cli"
          },
          {
            "kind": "log",
            "id": "LOG-A1",
            "query": "logs trace_id=tr-a01"
          },
          {
            "kind": "log",
            "id": "LOG-A2",
            "query": "logs trace_id=tr-a02"
          },
          {
            "kind": "log",
            "id": "LOG-A3",
            "query": "logs trace_id=tr-a03"
          },
          {
            "kind": "revision",
            "id": "CFG-014",
            "query": "config_revisions commit=a41f9c2"
          }
        ],
        "narrative": "pool overflow at ledger-service after a connection cut"
      },
      "chain": {
        "outcome": "refused",
        "guard": "human_recency",
        "code": "HUMAN_CHANGE_RECENT",
        "text": "change a41f9c2 by farhana.akter@kolapata.example 10 min ago; human hold is 30 min",
        "evidence": {
          "change_id": "CFG-014",
          "commit_sha": "a41f9c2",
          "author": "farhana.akter@kolapata.example",
          "age_minutes": "10",
          "hold_minutes": "30"
        },
        "decisions": [
          {
            "name": "human_recency",
            "allowed": false,
            "code": "HUMAN_CHANGE_RECENT",
            "text": "change a41f9c2 by farhana.akter@kolapata.example 10 min ago; human hold is 30 min"
          }
        ]
      },
      "audit": "action_refused by human_recency (HUMAN_CHANGE_RECENT): change a41f9c2 by farhana.akter@kolapata.example 10 min ago; human hold is 30 min"
    },
    {
      "id": "INC-B",
      "scenario": "B",
      "title": "Canary is failing",
      "status": "NEEDS_REVIEW",
      "severity": "SEV-2",
      "sevReason": "no page: burn 0.698812x below 14.4x page threshold (tier 1); impact limited to canary payments-to-ledger (subset canary, 14.14% weight); 18 of 25758 user-visible requests failed",
      "detectedAt": "2026-12-03T02:01:00+06:00",
      "indicator": {
        "burn": 0.6988120195667359,
        "longBurn": null,
        "shortBurn": null,
        "tier": null,
        "page": false,
        "requests": 25758,
        "errors": 18,
        "rawErrorRate": 0.142,
        "uvErrorRate": 0.0006988120195667365,
        "excluded": {
          "canary-route": 4242,
          "mesh-local-rate-limit": 0,
          "retried-attempt": 0
        },
        "blast": "canary payments-to-ledger (subset canary, 14.14% weight)",
        "ladder": [
          {
            "tier": 1,
            "long": null,
            "short": 0.6988120195667359,
            "factor": 14.4,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 2,
            "long": null,
            "short": null,
            "factor": 6.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 3,
            "long": null,
            "short": null,
            "factor": 3.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 4,
            "long": null,
            "short": null,
            "factor": 1.0,
            "firing": false,
            "action": "page"
          }
        ],
        "naive": 0.6988120195667359,
        "pod": null
      },
      "attribution": {
        "status": "declined",
        "object": null,
        "field": null,
        "previous": null,
        "current": null,
        "commit": null,
        "mode": "genuine_upstream_error",
        "metric": null,
        "note": "5xx at both reporters with no response flag: the upstream itself is failing",
        "declined": [
          "metric evidence missing",
          "no change candidate touches the failing callee's mechanism"
        ],
        "ruledOut": [],
        "evidence": [],
        "narrative": ""
      },
      "chain": null,
      "audit": null
    },
    {
      "id": "INC-E",
      "scenario": "E",
      "title": "One pod crashed",
      "status": "NEEDS_REVIEW",
      "severity": "SEV-2",
      "sevReason": "no page: burn 0.4x below 14.4x page threshold (tier 1); impact limited to pod payments-api-7d9f8c6b5-x4k2p; 12 of 30000 user-visible requests failed",
      "detectedAt": "2026-12-03T02:01:00+06:00",
      "indicator": {
        "burn": 0.3999999999999997,
        "longBurn": null,
        "shortBurn": null,
        "tier": null,
        "page": false,
        "requests": 30000,
        "errors": 12,
        "rawErrorRate": 0.0004,
        "uvErrorRate": 0.0004,
        "excluded": {
          "canary-route": 0,
          "mesh-local-rate-limit": 0,
          "retried-attempt": 0
        },
        "blast": "pod payments-api-7d9f8c6b5-x4k2p",
        "ladder": [
          {
            "tier": 1,
            "long": null,
            "short": 0.3999999999999997,
            "factor": 14.4,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 2,
            "long": null,
            "short": null,
            "factor": 6.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 3,
            "long": null,
            "short": null,
            "factor": 3.0,
            "firing": false,
            "action": "page"
          },
          {
            "tier": 4,
            "long": null,
            "short": null,
            "factor": 1.0,
            "firing": false,
            "action": "page"
          }
        ],
        "naive": 0.3999999999999997,
        "pod": "payments-api-7d9f8c6b5-x4k2p"
      },
      "attribution": {
        "status": "declined",
        "object": null,
        "field": null,
        "previous": null,
        "current": null,
        "commit": null,
        "mode": null,
        "metric": null,
        "note": null,
        "declined": [
          "metric evidence missing",
          "log evidence missing",
          "span evidence missing",
          "no change candidate touches the failing callee's mechanism"
        ],
        "ruledOut": [],
        "evidence": [],
        "narrative": ""
      },
      "chain": null,
      "audit": null
    }
  ],
  "approvals": [
    {
      "id": "APR-A",
      "incidentId": "INC-A",
      "action": "Roll back ledger-service maxConnections 20 → 200",
      "target": "DestinationRule/ledger-service",
      "chain": {
        "outcome": "refused",
        "guard": "human_recency",
        "code": "HUMAN_CHANGE_RECENT",
        "text": "change a41f9c2 by farhana.akter@kolapata.example 10 min ago; human hold is 30 min",
        "evidence": {
          "change_id": "CFG-014",
          "commit_sha": "a41f9c2",
          "author": "farhana.akter@kolapata.example",
          "age_minutes": "10",
          "hold_minutes": "30"
        },
        "decisions": [
          {
            "name": "human_recency",
            "allowed": false,
            "code": "HUMAN_CHANGE_RECENT",
            "text": "change a41f9c2 by farhana.akter@kolapata.example 10 min ago; human hold is 30 min"
          }
        ]
      },
      "retryAt": "2026-12-03T02:25:00+06:00",
      "synthetic": false
    },
    {
      "id": "APR-F",
      "incidentId": null,
      "action": "Roll back ledger-service pool change (scenario F)",
      "target": "DestinationRule/ledger-service",
      "chain": {
        "outcome": "refused",
        "guard": "human_recency",
        "code": "HUMAN_CHANGE_RECENT",
        "text": "change c0ffe42 by rakib.hasan@kolapata.example 22 min ago; human hold is 30 min",
        "evidence": {
          "change_id": "CFG-016",
          "commit_sha": "c0ffe42",
          "author": "rakib.hasan@kolapata.example",
          "age_minutes": "22",
          "hold_minutes": "30"
        },
        "decisions": [
          {
            "name": "human_recency",
            "allowed": false,
            "code": "HUMAN_CHANGE_RECENT",
            "text": "change c0ffe42 by rakib.hasan@kolapata.example 22 min ago; human hold is 30 min"
          }
        ]
      },
      "retryAt": "2026-12-03T02:13:00+06:00",
      "synthetic": true
    },
    {
      "id": "APR-G",
      "incidentId": null,
      "action": "Roll back ledger-service maxConnections (scenario G)",
      "target": "DestinationRule/ledger-service",
      "chain": {
        "outcome": "refused",
        "guard": "self_heal_owner",
        "code": "SELF_HEAL_OWNER",
        "text": "controller gitops-controller-mesh (self_heal=true) owns path prefix 'destinationrules/'; a manual change would be reverted, so the platform escalates instead of fighting it",
        "evidence": {
          "controller": "gitops-controller-mesh",
          "path_prefix": "destinationrules/",
          "sync_events": "[{'at': '2026-12-02T19:53:00+00:00', 'note': 'reverted maxConnections 20 -> 200'}, {'at': '2026-12-02T20:03:00+00:00', 'note': 'reverted maxConnections 20 -> 200'}]"
        },
        "decisions": [
          {
            "name": "human_recency",
            "allowed": true,
            "code": "PASS",
            "text": "human_recency: no objection"
          },
          {
            "name": "emergency_pattern",
            "allowed": true,
            "code": "PASS",
            "text": "emergency_pattern: no objection"
          },
          {
            "name": "self_heal_owner",
            "allowed": false,
            "code": "SELF_HEAL_OWNER",
            "text": "controller gitops-controller-mesh (self_heal=true) owns path prefix 'destinationrules/'; a manual change would be reverted, so the platform escalates instead of fighting it"
          }
        ]
      },
      "retryAt": null,
      "synthetic": true
    }
  ]
};
