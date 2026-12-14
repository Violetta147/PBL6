"""Native ThingsBoard CE widgets bound to one device, without sample data."""
from uuid import NAMESPACE_URL, uuid5


def configuration(device_id: str, label: str) -> dict:
    def uid(name):
        return str(uuid5(NAMESPACE_URL, f"pbl6/{device_id}/{name}"))

    alias = uid("edge")
    widgets, positions = {}, {}
    teal, blue, amber = "#087965", "#285eb6", "#9c5400"

    def add(kind, title, keys, rect, settings, **extra):
        x, y, w, h = rect
        key = uid(title)
        chart = kind == "line_chart"
        data = []
        for name, text, color in keys:
            options = {"type": "line", "showInLegend": True, "lineSettings": {
                "showLine": True, "showPoints": True, "pointSize": 5, "smooth": False,
            }} if chart else {}
            data.append({"name": name, "label": text, "type": "timeseries",
                         "color": color, "settings": options})
        config = {
            "title": title, "showTitle": chart, "showLegend": False,
            "color": "#193448", "backgroundColor": "#ffffff", "padding": "0px",
            "showTitleIcon": False, "enableFullscreen": chart, "dropShadow": False,
            "useDashboardTimewindow": True, "showTitleTooltip": False,
            "datasources": [{"type": "entity", "entityAliasId": alias, "dataKeys": data}],
            "settings": settings, **extra,
        }
        widgets[key] = {"id": key, "typeFullFqn": "system." + kind, "config": config,
                        "type": "timeseries" if chart else "latest", "sizeX": w, "sizeY": h}
        positions[key] = {"col": x, "row": y, "sizeX": w, "sizeY": h,
                          "mobileOrder": len(positions), "mobileHeight": 6 if chart else 3}

    add("cards.markdown_card", "Nguồn dữ liệu", [
        ("edge_status", "status", teal), ("last_seen", "time", teal),
    ], (0, 0, 24, 2), {
        "useMarkdownTextFunction": False, "applyDefaultMarkdownStyle": False,
        "markdownTextPattern": (
            '<div class="p6"><div><small>SIGN TO SPEECH</small><strong>' + label +
            '</strong></div><div><b>${status}</b><span>Lần gửi cuối · ${time}</span></div></div>'
        ),
        "markdownCss": (
            ".p6{display:flex;align-items:center;justify-content:space-between;padding:8px 20px;"
            "gap:8px;box-sizing:border-box;height:100%;background:#112633;color:#f4faf9;flex-wrap:wrap}"
            ".p6 small,.p6 span,.p6 strong,.p6 b{display:block;line-height:1.4}"
            ".p6 small,.p6 b{color:#75e6cc;font-weight:600}.p6 small{letter-spacing:1.4px}"
            ".p6 strong{font-size:clamp(17px,2vw,24px)}.p6 span{color:#d1e5eb;font-size:13px}"
            "@media(max-width:600px){.p6{padding:10px 16px;gap:4px}.p6 b{font-size:14px}}"
        ),
    }, backgroundColor="#112633")
    for i, (key, text, color) in enumerate([
        ("session_count", "Phiên đã bắt đầu", teal), ("gloss_count", "Gloss đã nhận", blue),
        ("current_sw_version", "Mô hình đang dùng", teal), ("ota_status", "Cập nhật từ xa", amber),
    ]):
        add("cards.value_card", text, [(key, text, color)], (i * 6, 2, 6, 3), {
            "layout": "square", "showLabel": True, "showIcon": False, "showDate": False,
            "valueColor": {"type": "constant", "color": color},
            "labelColor": {"type": "constant", "color": "#375166"},
            "valueFont": {"family": "Roboto", "size": 30 if i < 2 else 21,
                          "sizeUnit": "px", "weight": "500", "style": "normal"},
        }, decimals=0)
    for x, title, keys, units in [
        (0, "Độ trễ nhận dạng từng ký hiệu", [("latency_ms", "Chờ và nhận dạng", teal)], "ms"),
        (12, "Tốc độ xử lý khi có hình", [
            ("capture_fps", "Video", blue), ("pose_fps", "Tư thế", teal),
        ], "fps"),
    ]:
        add("line_chart", title, keys, (x, 5, 12, 8), {
            "showLegend": True, "dataZoom": True, "showTooltip": True,
            "legendConfig": {"direction": "column", "position": "top", "showLatest": True,
                             "showMin": False, "showMax": False, "showAvg": False, "showTotal": False},
        }, units=units, decimals=1, padding="14px")
    main = {"widgets": positions, "gridSettings": {
        "columns": 24, "margin": 12, "outerMargin": True, "backgroundColor": "#edf3f6",
    }}
    return {
        "widgets": widgets,
        "states": {"default": {"name": "Sign to Speech", "root": True, "layouts": {"main": main}}},
        "entityAliases": {alias: {"id": alias, "alias": label, "filter": {
            "type": "singleEntity", "resolveMultiple": False,
            "singleEntity": {"entityType": "DEVICE", "id": device_id},
        }}},
        "timewindow": {"selectedTab": 0, "realtime": {"interval": 1000, "timewindowMs": 600000},
                       "aggregation": {"type": "NONE", "limit": 2500}},
        "settings": {"showTitle": False, "showDashboardsSelect": True, "showDashboardTimewindow": True},
        "filters": {},
    }
