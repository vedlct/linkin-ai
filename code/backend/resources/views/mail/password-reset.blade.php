<x-mail::message>
# Reset your password

{{ $user->full_name }}, somebody asked for a way back into the KnitOps account
registered to {{ $user->email }}.

<x-mail::button :url="$url">
Choose a new password
</x-mail::button>

The link is good for {{ $minutes }} minutes and can be used once. Using it signs
out every session the account has open, including any you did not start.

If this was not you, nothing has changed and you can ignore this message — but
if you did not ask and would not expect anyone else to, tell your administrator.

<x-mail::subcopy>
If the button does not work, paste this into your browser:
{{ $url }}
</x-mail::subcopy>
</x-mail::message>
