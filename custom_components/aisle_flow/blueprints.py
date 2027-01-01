"""Auto-provisioned Home Assistant Automation Blueprints for Aisle Flow Companion App notifications."""

from __future__ import annotations

from contextlib import suppress
import logging
from pathlib import Path
from typing import Final

from homeassistant.core import HomeAssistant

from .const import BLUEPRINT_SUBDIR

_LOGGER = logging.getLogger(__name__)

BLUEPRINT_AFTER_UNDO_FILENAME: Final = "checkout_notify_after_undo.yaml"
BLUEPRINT_INSTANT_RETRACT_FILENAME: Final = "checkout_notify_instant_retract.yaml"

_SHARED_TARGET_SERVICES_TEMPLATE: Final = """\
{%- set apply_skip = (skip_shopper_device | bool) and ((trigger.id | default('completed')) != 'undone') -%}
{%- set tracker_ns = namespace(items=[]) -%}
{%- if apply_skip and shopper_user_id -%}
  {%- for p in states.person -%}
    {%- if p.attributes.get('user_id') == shopper_user_id -%}
      {%- for dt in (p.attributes.get('device_trackers') or []) -%}
        {%- set tracker_ns.items = tracker_ns.items + [dt] -%}
      {%- endfor -%}
    {%- endif -%}
  {%- endfor -%}
{%- endif -%}
{%- set dev_list = [notify_devices] if (notify_devices is string) else (notify_devices if (notify_devices is iterable) else []) -%}
{%- set svc_ns = namespace(items=[]) -%}
{%- for dev_id in dev_list -%}
  {%- if dev_id -%}
    {%- set dev_ents = device_entities(dev_id) or [] -%}
    {%- set is_shopper_dev = apply_skip and ((dev_ents | select('in', tracker_ns.items) | list | count) > 0) -%}
    {%- if not is_shopper_dev -%}
      {%- set dev_name = device_attr(dev_id, 'name') or device_attr(dev_id, 'name_by_user') or '' -%}
      {%- set dev_slug = ('mobile_app_' ~ dev_name) | slugify -%}
      {%- if dev_slug and dev_slug != 'mobile_app' -%}
        {%- set full_svc = 'notify.' ~ dev_slug -%}
        {%- if full_svc not in svc_ns.items -%}
          {%- set svc_ns.items = svc_ns.items + [full_svc] -%}
        {%- endif -%}
      {%- endif -%}
    {%- endif -%}
  {%- endif -%}
{%- endfor -%}
{%- for raw_svc in ((extra_notify_services_raw or '') | string).split(',') -%}
  {%- set clean_svc = raw_svc | trim -%}
  {%- if clean_svc -%}
    {%- set normalized_svc = clean_svc if ('.' in clean_svc) else ('notify.' ~ clean_svc) -%}
    {%- if normalized_svc not in svc_ns.items -%}
      {%- set svc_ns.items = svc_ns.items + [normalized_svc] -%}
    {%- endif -%}
  {%- endif -%}
{%- endfor -%}
{{ svc_ns.items }}"""

_SHARED_STORE_MATCHES_TEMPLATE: Final = """\
{%- set raw = (store_filter_raw or '') | string | trim -%}
{%- if not raw -%}
  {{ true }}
{%- else -%}
  {%- set ns = namespace(tokens=[]) -%}
  {%- for part in raw.split(',') -%}
    {%- set tok = part | trim | lower -%}
    {%- if tok -%}
      {%- set ns.tokens = ns.tokens + [tok] -%}
    {%- endif -%}
  {%- endfor -%}
  {{ (ns.tokens | count == 0) or ((store_id | lower) in ns.tokens) or ((store_name | lower) in ns.tokens) }}
{%- endif -%}"""

_SHARED_PUSH_MESSAGE_TEMPLATE: Final = """\
{%- set who = shopper_name if shopper_name else 'Someone' -%}
{%- set noun = 'item' if checked_out_count == 1 else 'items' -%}
{%- set items_part = (': ' ~ item_summary) if item_summary else '' -%}
{%- if remaining_count > 0 and remaining_starred_count > 0 -%}
  {%- set rem_part = ' (' ~ remaining_count ~ ' left, ' ~ remaining_starred_count ~ ' starred)' -%}
{%- elif remaining_count > 0 -%}
  {%- set rem_part = ' (' ~ remaining_count ~ ' left on list)' -%}
{%- else -%}
  {%- set rem_part = '' -%}
{%- endif -%}
{{ who ~ ' checked out ' ~ checked_out_count ~ ' ' ~ noun ~ items_part ~ rem_part }}"""


def _indent_block(text: str, spaces: int) -> str:
    pad = " " * spaces
    return "\n".join(f"{pad}{line}" if line else "" for line in text.splitlines())


BLUEPRINT_AFTER_UNDO_YAML: Final = f"""\
blueprint:
  name: "Aisle Flow — Checkout Push Notification (After Undo Window)"
  description: >-
    Sends an OS mobile push notification via the Home Assistant Companion App when an
    Aisle Flow store list is checked out—waiting past the Undo toast window first so
    accidental checkouts cancelled with Undo never buzz household phones.
  domain: automation
  author: Neural Tinker
  input:
    notify_devices:
      name: Companion App mobile devices
      description: >-
        Select one or more phones or tablets running the Home Assistant Companion App
        to receive the OS push notification.
      default: []
      selector:
        device:
          multiple: true
          filter:
            - integration: mobile_app
    undo_grace_seconds:
      name: Undo grace delay
      description: >-
        Seconds to wait after Checkout before sending the push notification. If the
        shopper taps Undo during this window, the notification is cancelled automatically.
      default: 12
      selector:
        number:
          min: 5
          max: 35
          step: 1
          unit_of_measurement: s
          mode: slider
    shared_lists_only:
      name: Shared store lists only
      description: >-
        When enabled, only sends notifications for store lists shared with at least one
        other household member.
      default: false
      selector:
        boolean: {{}}
    skip_shopper_device:
      name: Skip notifying the shopper's own device
      description: >-
        When enabled, automatically skips any Companion App device linked to the shopper's
        Home Assistant Person entity so one automation can target all household phones
        without buzzing the person who tapped Checkout.
      default: false
      selector:
        boolean: {{}}
    store_filter:
      name: Filter by store list (optional)
      description: >-
        Optional comma-separated store names or store IDs (for example: Costco Wholesale,
        Trader Joe's). Leave blank to notify for all store lists.
      default: ""
      selector:
        text: {{}}
    click_url:
      name: Companion App tap path
      description: >-
        Dashboard path opened when tapping the push notification on iOS or Android
        (for example: /groceries or /lovelace/0).
      default: "/lovelace/0"
      selector:
        text: {{}}
    extra_notify_services:
      name: Additional notify services (optional)
      description: >-
        Optional comma-separated Home Assistant notify services (for example:
        notify.household_phones) in addition to or instead of Companion App devices.
      default: ""
      selector:
        text: {{}}

mode: parallel
max: 10
max_exceeded: silent

triggers:
  - trigger: event
    event_type: aisle_flow_checkout

variables:
  notify_devices: !input notify_devices
  shared_lists_only: !input shared_lists_only
  skip_shopper_device: !input skip_shopper_device
  store_filter_raw: !input store_filter
  click_url_raw: !input click_url
  extra_notify_services_raw: !input extra_notify_services
  ev_data: >-
    {{{{ trigger.event.data if (trigger is defined and trigger.event is defined and trigger.event.data is mapping) else {{}} }}}}
  checkout_id: "{{{{ (ev_data.get('checkout_id') or '') | string }}}}"
  store_id: "{{{{ (ev_data.get('store_id') or '') | string }}}}"
  store_name: "{{{{ (ev_data.get('store_name') or 'Grocery Store') | string }}}}"
  is_shared: "{{{{ ev_data.get('is_shared', false) | bool }}}}"
  shopper_user_id: "{{{{ (ev_data.get('user_id') or '') | string }}}}"
  shopper_name: "{{{{ (ev_data.get('user_name') or '') | string }}}}"
  checked_out_count: "{{{{ (ev_data.get('checked_out_count') or 0) | int(0) }}}}"
  remaining_count: "{{{{ (ev_data.get('remaining_count') or 0) | int(0) }}}}"
  remaining_starred_count: "{{{{ (ev_data.get('remaining_starred_count') or 0) | int(0) }}}}"
  item_summary: "{{{{ (ev_data.get('item_summary') or '') | string }}}}"
  click_url: >-
    {{{{ (click_url_raw | string | trim) if (click_url_raw | string | trim) else '/lovelace/0' }}}}
  store_matches: >-
{_indent_block(_SHARED_STORE_MATCHES_TEMPLATE, 4)}
  target_services: >-
{_indent_block(_SHARED_TARGET_SERVICES_TEMPLATE, 4)}
  push_title: "{{{{ store_name ~ ' Checkout' }}}}"
  push_message: >-
{_indent_block(_SHARED_PUSH_MESSAGE_TEMPLATE, 4)}

conditions: []

actions:
  - condition: template
    value_template: "{{{{ checked_out_count > 0 }}}}"
  - condition: template
    value_template: "{{{{ (not (shared_lists_only | bool)) or is_shared }}}}"
  - condition: template
    value_template: "{{{{ store_matches | bool }}}}"
  - condition: template
    value_template: "{{{{ (target_services | count) > 0 }}}}"
  - wait_for_trigger:
      - trigger: event
        event_type: aisle_flow_checkout_undone
        event_data:
          checkout_id: "{{{{ checkout_id }}}}"
    timeout:
      seconds: !input undo_grace_seconds
    continue_on_timeout: true
  - condition: template
    value_template: "{{{{ not wait.completed }}}}"
  - repeat:
      for_each: "{{{{ target_services }}}}"
      sequence:
        - action: "{{{{ repeat.item }}}}"
          continue_on_error: true
          data:
            title: "{{{{ push_title }}}}"
            message: "{{{{ push_message }}}}"
            data:
              tag: "{{{{ 'aisle_flow_' ~ checkout_id }}}}"
              url: "{{{{ click_url }}}}"
              clickAction: "{{{{ click_url }}}}"
"""

BLUEPRINT_INSTANT_RETRACT_YAML: Final = f"""\
blueprint:
  name: "Aisle Flow — Checkout Push Notification (Instant + Undo Retraction)"
  description: >-
    Immediately sends an OS mobile push notification via the Home Assistant Companion App
    when an Aisle Flow store list is checked out, and automatically retracts (clears) the
    notification from iOS and Android lock screens if the shopper taps Undo.
  domain: automation
  author: Neural Tinker
  input:
    notify_devices:
      name: Companion App mobile devices
      description: >-
        Select one or more phones or tablets running the Home Assistant Companion App
        to receive the OS push notification.
      default: []
      selector:
        device:
          multiple: true
          filter:
            - integration: mobile_app
    shared_lists_only:
      name: Shared store lists only
      description: >-
        When enabled, only sends notifications for store lists shared with at least one
        other household member.
      default: false
      selector:
        boolean: {{}}
    skip_shopper_device:
      name: Skip notifying the shopper's own device
      description: >-
        When enabled, automatically skips any Companion App device linked to the shopper's
        Home Assistant Person entity so one automation can target all household phones
        without buzzing the person who tapped Checkout.
      default: false
      selector:
        boolean: {{}}
    store_filter:
      name: Filter by store list (optional)
      description: >-
        Optional comma-separated store names or store IDs (for example: Costco Wholesale,
        Trader Joe's). Leave blank to notify for all store lists.
      default: ""
      selector:
        text: {{}}
    click_url:
      name: Companion App tap path
      description: >-
        Dashboard path opened when tapping the push notification on iOS or Android
        (for example: /groceries or /lovelace/0).
      default: "/lovelace/0"
      selector:
        text: {{}}
    extra_notify_services:
      name: Additional notify services (optional)
      description: >-
        Optional comma-separated Home Assistant notify services (for example:
        notify.household_phones) in addition to or instead of Companion App devices.
      default: ""
      selector:
        text: {{}}

mode: parallel
max: 10
max_exceeded: silent

triggers:
  - trigger: event
    event_type: aisle_flow_checkout
    id: completed
  - trigger: event
    event_type: aisle_flow_checkout_undone
    id: undone

variables:
  notify_devices: !input notify_devices
  shared_lists_only: !input shared_lists_only
  skip_shopper_device: !input skip_shopper_device
  store_filter_raw: !input store_filter
  click_url_raw: !input click_url
  extra_notify_services_raw: !input extra_notify_services
  ev_data: >-
    {{{{ trigger.event.data if (trigger is defined and trigger.event is defined and trigger.event.data is mapping) else {{}} }}}}
  checkout_id: "{{{{ (ev_data.get('checkout_id') or '') | string }}}}"
  store_id: "{{{{ (ev_data.get('store_id') or '') | string }}}}"
  store_name: "{{{{ (ev_data.get('store_name') or 'Grocery Store') | string }}}}"
  is_shared: "{{{{ ev_data.get('is_shared', false) | bool }}}}"
  shopper_user_id: "{{{{ (ev_data.get('user_id') or '') | string }}}}"
  shopper_name: "{{{{ (ev_data.get('user_name') or '') | string }}}}"
  checked_out_count: "{{{{ (ev_data.get('checked_out_count') or 0) | int(0) }}}}"
  remaining_count: "{{{{ (ev_data.get('remaining_count') or 0) | int(0) }}}}"
  remaining_starred_count: "{{{{ (ev_data.get('remaining_starred_count') or 0) | int(0) }}}}"
  item_summary: "{{{{ (ev_data.get('item_summary') or '') | string }}}}"
  click_url: >-
    {{{{ (click_url_raw | string | trim) if (click_url_raw | string | trim) else '/lovelace/0' }}}}
  store_matches: >-
{_indent_block(_SHARED_STORE_MATCHES_TEMPLATE, 4)}
  target_services: >-
{_indent_block(_SHARED_TARGET_SERVICES_TEMPLATE, 4)}
  push_title: "{{{{ store_name ~ ' Checkout' }}}}"
  push_message: >-
{_indent_block(_SHARED_PUSH_MESSAGE_TEMPLATE, 4)}

conditions: []

actions:
  - condition: template
    value_template: "{{{{ (checkout_id | length) > 0 }}}}"
  - condition: template
    value_template: "{{{{ (not (shared_lists_only | bool)) or is_shared }}}}"
  - condition: template
    value_template: "{{{{ store_matches | bool }}}}"
  - condition: template
    value_template: "{{{{ (target_services | count) > 0 }}}}"
  - choose:
      - conditions:
          - condition: trigger
            id: completed
          - condition: template
            value_template: "{{{{ checked_out_count > 0 }}}}"
        sequence:
          - repeat:
              for_each: "{{{{ target_services }}}}"
              sequence:
                - action: "{{{{ repeat.item }}}}"
                  continue_on_error: true
                  data:
                    title: "{{{{ push_title }}}}"
                    message: "{{{{ push_message }}}}"
                    data:
                      tag: "{{{{ 'aisle_flow_' ~ checkout_id }}}}"
                      url: "{{{{ click_url }}}}"
                      clickAction: "{{{{ click_url }}}}"
      - conditions:
          - condition: trigger
            id: undone
        sequence:
          - repeat:
              for_each: "{{{{ target_services }}}}"
              sequence:
                - action: "{{{{ repeat.item }}}}"
                  continue_on_error: true
                  data:
                    message: clear_notification
                    data:
                      tag: "{{{{ 'aisle_flow_' ~ checkout_id }}}}"
"""

MANAGED_BLUEPRINTS: Final[dict[str, str]] = {
    BLUEPRINT_AFTER_UNDO_FILENAME: BLUEPRINT_AFTER_UNDO_YAML,
    BLUEPRINT_INSTANT_RETRACT_FILENAME: BLUEPRINT_INSTANT_RETRACT_YAML,
}


def get_blueprints_dir(hass: HomeAssistant) -> Path:
    """Return `<config>/blueprints/automation/aisle_flow` path without disk I/O."""
    return Path(hass.config.path("blueprints", "automation", BLUEPRINT_SUBDIR))


def _install_blueprints_sync(blueprints_dir: Path) -> None:
    """Create or update managed Aisle Flow automation blueprints off the event loop."""
    try:
        blueprints_dir.mkdir(parents=True, exist_ok=True)
        for filename, content in MANAGED_BLUEPRINTS.items():
            target = blueprints_dir / filename
            existing: str | None = None
            if target.is_file():
                with suppress(OSError, UnicodeDecodeError):
                    existing = target.read_text(encoding="utf-8")
            if existing != content:
                target.write_text(content, encoding="utf-8")
    except OSError as err:
        _LOGGER.warning(
            "Unable to provision Aisle Flow automation blueprints in %s: %s",
            blueprints_dir,
            err,
        )


def _remove_blueprints_sync(blueprints_dir: Path) -> None:
    """Remove managed Aisle Flow automation blueprints on integration uninstall."""
    if not blueprints_dir.is_dir():
        return
    for filename in MANAGED_BLUEPRINTS:
        with suppress(OSError):
            (blueprints_dir / filename).unlink(missing_ok=True)
    with suppress(OSError):
        if not any(blueprints_dir.iterdir()):
            blueprints_dir.rmdir()


async def async_install_blueprints(hass: HomeAssistant) -> None:
    """Provision Aisle Flow Companion App blueprints into `<config>/blueprints/automation/aisle_flow/`."""
    blueprints_dir = get_blueprints_dir(hass)
    await hass.async_add_executor_job(_install_blueprints_sync, blueprints_dir)


async def async_remove_blueprints(hass: HomeAssistant) -> None:
    """Cleanly remove managed Aisle Flow blueprints on integration deletion."""
    blueprints_dir = get_blueprints_dir(hass)
    await hass.async_add_executor_job(_remove_blueprints_sync, blueprints_dir)
