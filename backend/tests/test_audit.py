def test_start_date_out_of_range(client, auth_headers):
    body = {"start_date": "9999-12-31", "pareto_solution": {"allocations": {}}}
    assert client.post("/api/sprints", json=body, headers=auth_headers()).status_code == 422
